import { Match } from "effect";
import { parseIssueUrl } from "@canopy/domain";
import { isJsonArray, isNumber, objectOf, str, type JsonObject, type JsonValue } from "@canopy/domain/json";
import { diagnostic } from "../../module-lists/diagnostics.ts";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { issue, issueLabel, projectKey } from "./common.ts";
import {
  authorFilter,
  collectIssues,
  issueAssignee,
  issueAuthor,
  IssueInvalidResponse,
  issuePayload,
  mapBounded,
  PAGE_SIZE,
  READ_CONCURRENCY,
  type IssueFilters,
  type IssuePage,
  type IssueState,
} from "./list-common.ts";

const tool = "list_issues";
const openStates = ["backlog", "unstarted", "started", "triage"];
const closedStates = ["completed", "canceled"];
const linearPath = /^\/([a-z\d_-]+)\/issue\/([^/]+)(?:\/[^/]+)?\/?$/i;

function linearState(value: string): Exclude<IssueState, "all"> {
  if (openStates.includes(value)) return "open";

  if (closedStates.includes(value)) return "closed";

  return "unknown";
}

const linearKey = /^[\w-]{1,128}$/;

/** Only creator metadata the payload actually carries. A bare `createdBy` string is a label, not a key. */
export function linearCreator(row: JsonObject) {
  const nested = row["creator"] ?? row["createdBy"];
  const person = objectOf(nested);
  const key = str(row["creatorId"]) || str(person["id"]);
  const label = str(person["name"]) || str(person["displayName"]) || str(nested);

  return linearKey.test(key) ? issueAuthor(key, label) : {};
}

const priorities = ["No priority", "Urgent", "High", "Medium", "Low"];

function linearPriority(row: JsonObject) {
  const priority = row["priority"];
  const label = str(objectOf(priority)["name"]) || str(row["priorityLabel"]) || str(priority);

  if (label) return issueLabel(label);
  const value = objectOf(priority)["value"] ?? priority;

  return isNumber(value) ? (priorities[value] ?? "") : "";
}

function linearRow(raw: JsonValue, statusType: string, project: string) {
  const row = objectOf(raw);
  const id = str(row["id"]);
  const key = str(row["identifier"]);
  const url = parseIssueUrl(str(row["url"]));
  const path = url && linearPath.exec(url.pathname);
  const tenant = str(row["organizationId"]) || str(row["workspaceId"]) || path?.[1]?.toLowerCase();
  const actualProject = str(row["projectId"]) || str(objectOf(row["project"])["id"]);

  if (
    !url ||
    url.origin !== "https://linear.app" ||
    !id ||
    !projectKey.test(key) ||
    !tenant ||
    path?.[2]?.toLowerCase() !== key.toLowerCase() ||
    (project && actualProject && project.toLowerCase() !== actualProject.toLowerCase())
  )
    return;

  const state = objectOf(row["state"]);
  const status = str(row["status"]) || str(state["name"]) || str(row["state"]);
  const knownType = str(row["statusType"]) || str(state["type"]) || str(row["stateType"]);
  const classified = linearState((knownType || statusType).toLowerCase());

  if (statusType && classified !== linearState(statusType)) return;

  const hit = issue(key, str(row["title"]), url, str(row["description"]), status);
  const assignee = objectOf(row["assignee"]);
  const assigneeLabel = str(assignee["name"]) || str(row["assignee"]);

  return (
    hit && {
      ...hit,
      state: classified,
      canonicalKey: `linear:${tenant}:${id}`,
      priority: linearPriority(row),
      created: str(row["createdAt"]),
      updated: str(row["updatedAt"]),
      trackerProject: actualProject || project,
      ...issueAssignee(str(row["assigneeId"]) || str(assignee["id"]), assigneeLabel),
      ...linearCreator(row),
    }
  );
}

const projectLimit = 8;
const viewerTool = "get_user";
const creatorArguments = ["createdBy", "creator", "createdById", "creatorId"];

/** A creator predicate: an advertised read-only argument, else a local comparison of disclosed creator IDs. */
interface LinearAuthor {
  key: string;
  argument: string;
  viewer: string;
}

const named = (entries: readonly (readonly [boolean, string])[]) => entries.flatMap(([on, name]) => (on ? [name] : []));

function unsupportedFilters(reader: IssueReader, filters: IssueFilters, projects: readonly string[]) {
  const { state, assignee, query } = filters;
  const assigned = assignee !== "" && assignee !== "unassigned";

  return named([
    [state === "unknown" || (state !== "all" && !reader.supports(tool, "state", "string")), "state"],
    [assignee === "unassigned" && !reader.supports(tool, "unassigned", "boolean"), "assignee"],
    [assigned && !reader.supports(tool, "assignee", "string"), "assignee"],
    [query !== "" && !reader.supports(tool, "query", "string"), "query"],
    [projects.some(Boolean) && !reader.supports(tool, "project", "string"), "project"],
  ]);
}

async function linearViewer(reader: IssueReader) {
  if (!reader.supports(viewerTool, "query", "string")) return "";

  const data = objectOf(
    await reader
      .call(viewerTool, { query: "me" })
      .then(issuePayload)
      .catch(() => undefined),
  );

  const id = str(data["id"]) || str(objectOf(data["user"])["id"]);

  return linearKey.test(id) ? id : "";
}

async function linearAuthor(reader: IssueReader, filter: string | undefined): Promise<LinearAuthor | undefined> {
  const author = authorFilter(filter);

  if (author.kind === "all") return undefined;
  const viewer = author.kind === "me" ? await linearViewer(reader) : "";
  const key = author.kind === "me" ? viewer : author.key;

  if (!linearKey.test(key)) throw new IssueFilterUnsupported(["author"]);
  const argument = creatorArguments.find((name) => reader.supports(tool, name, "string")) ?? "";

  return { key, argument, viewer };
}

function supportedFilters(reader: IssueReader) {
  const assignee = reader.supports(tool, "assignee", "string");

  return named([
    [reader.supports(tool, "state", "string"), "state"],
    [reader.supports(tool, "query", "string"), "query"],
    [assignee, "assignee:me"],
    [assignee, "assignee:user"],
    [reader.supports(tool, "unassigned", "boolean"), "assignee:unassigned"],
    [reader.supports(viewerTool, "query", "string"), "author:me"],
    [true, "author:user"],
  ]);
}

interface LinearStream {
  project: string;
  status: string;
}

function readStream(
  reader: IssueReader,
  filters: IssueFilters,
  author: LinearAuthor | undefined,
  { project, status }: LinearStream,
  now: () => number,
) {
  const { query, assignee } = filters;
  const assigneeFilter = assignee.startsWith("user:") ? assignee.slice(5) : assignee;

  return collectIssues(async (cursor) => {
    const data = objectOf(
      issuePayload(
        await reader.call(tool, {
          limit: PAGE_SIZE,
          ...(project && { project }),
          ...(status && { state: status }),
          ...(query && { query }),
          ...(assigneeFilter && assignee !== "unassigned" && { assignee: assigneeFilter }),
          ...(assignee === "unassigned" && { unassigned: true }),
          ...(author?.argument && { [author.argument]: author.key }),
          ...(cursor && { cursor }),
        }),
      ),
    );

    const issues = data["issues"];

    if (!isJsonArray(issues)) throw new IssueInvalidResponse();

    const next = reader.supports(tool, "cursor", "string") ? str(data["cursor"]) || str(data["nextCursor"]) : "";
    const rows = issues.slice(0, PAGE_SIZE).flatMap((raw) => linearRow(raw, status, project) ?? []);
    // Without an upstream predicate only disclosed creators can match; unknown creators are withheld.
    const unknown = author && !author.argument ? rows.filter((row) => !row.authorKey).length : 0;
    const matching = author && !author.argument ? rows.filter((row) => row.authorKey === author.key) : rows;

    return {
      items: matching.map((row) => {
        const viewerIsAuthor = author?.viewer ? (author.argument ? true : row.authorKey === author.viewer) : undefined;

        return viewerIsAuthor === undefined ? row : { ...row, viewerIsAuthor };
      }),
      next,
      complete: issues.length <= PAGE_SIZE && (data["hasNextPage"] === false || data["hasMore"] === false),
      ...(unknown && { diagnostics: [diagnostic("metadata_unavailable", { unit: "rows", affectedCount: unknown })] }),
    };
  }, now);
}

/**
 * Project and workflow-state streams run with at most two reads in flight; each stream pages
 * sequentially. Projects beyond the cap are reported with their exact count.
 */
export async function linearIssuePages(
  reader: IssueReader,
  filters: IssueFilters,
  projects: readonly string[],
  now: () => number,
): Promise<IssuePage[]> {
  const unsupported = unsupportedFilters(reader, filters, projects);

  if (unsupported.length) throw new IssueFilterUnsupported(unsupported);
  const author = await linearAuthor(reader, filters.author);
  const visible = projects.slice(0, projectLimit);

  const byState = Match.value(filters.state).pipe(
    Match.when("open", () => openStates),
    Match.when("closed", () => closedStates),
    Match.orElse(() => [""]),
  );

  const streams = visible.flatMap((project) => byState.map((status) => ({ project, status })));
  const filtersSupported = supportedFilters(reader);

  const pages: IssuePage[] = await mapBounded(streams, READ_CONCURRENCY, async (stream) => {
    const page = await readStream(reader, filters, author, stream, now);

    const withheld =
      page.state === "ready" && page.diagnostics?.some((entry) => entry.reason === "metadata_unavailable");

    return {
      ...page,
      ...(withheld && { state: "partial" }),
      supportedFilters: filtersSupported,
      ...(author?.viewer && { viewerKey: author.viewer }),
    };
  });

  if (projects.length > visible.length)
    pages.push({
      items: [],
      state: "partial",
      diagnostics: [
        diagnostic("project_limit", {
          unit: "projects",
          affectedCount: visible.length,
          omittedCount: projects.length - visible.length,
        }),
      ],
    });

  return pages;
}
