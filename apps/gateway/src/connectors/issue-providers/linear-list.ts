import { Match } from "effect";
import { parseIssueUrl } from "@canopy/domain";
import { isJsonArray, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { issue, projectKey } from "./common.ts";
import {
  collectIssues,
  issueAssignee,
  issuePayload,
  PAGE_SIZE,
  type IssueFilters,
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
      updated: str(row["updatedAt"]),
      trackerProject: actualProject || project,
      ...issueAssignee(str(row["assigneeId"]) || str(assignee["id"]), assigneeLabel),
    }
  );
}

export async function linearIssuePages(
  reader: IssueReader,
  filters: IssueFilters,
  projects: readonly string[],
  now: () => number,
) {
  const { query, state, assignee } = filters;

  const byState = Match.value(state).pipe(
    Match.when("open", () => openStates),
    Match.when("closed", () => closedStates),
    Match.orElse(() => [""]),
  );

  if (
    state === "unknown" ||
    (state !== "all" && !reader.supports(tool, "state", "string")) ||
    (assignee === "unassigned" && !reader.supports(tool, "unassigned", "boolean")) ||
    (assignee && assignee !== "unassigned" && !reader.supports(tool, "assignee", "string")) ||
    (query && !reader.supports(tool, "query", "string")) ||
    (projects.some(Boolean) && !reader.supports(tool, "project", "string"))
  )
    throw new IssueFilterUnsupported();

  const pages = [];
  const assigneeFilter = assignee.startsWith("user:") ? assignee.slice(5) : assignee;

  for (const project of projects)
    for (const status of byState) {
      pages.push(
        await collectIssues(async (cursor) => {
          const data = objectOf(
            issuePayload(
              await reader.call(tool, {
                limit: PAGE_SIZE,
                ...(project && { project }),
                ...(status && { state: status }),
                ...(query && { query }),
                ...(assigneeFilter && assignee !== "unassigned" && { assignee: assigneeFilter }),
                ...(assignee === "unassigned" && { unassigned: true }),
                ...(cursor && { cursor }),
              }),
            ),
          );

          const issues = data["issues"];

          if (!isJsonArray(issues)) throw new Error("Invalid Linear issue list");

          const next = reader.supports(tool, "cursor", "string") ? str(data["cursor"]) || str(data["nextCursor"]) : "";

          return {
            items: issues.slice(0, PAGE_SIZE).flatMap((raw) => linearRow(raw, status, project) ?? []),
            next,
            complete: issues.length <= PAGE_SIZE && (data["hasNextPage"] === false || data["hasMore"] === false),
          };
        }, now),
      );
    }

  return pages;
}
