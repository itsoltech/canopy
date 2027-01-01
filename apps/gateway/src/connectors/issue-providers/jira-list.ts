import { Match, Predicate } from "effect";
import { isJsonArray, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { McpFailure } from "../../bots/mcp-errors.ts";
import { diagnostic } from "../../module-lists/diagnostics.ts";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { issue, issueLabel, projectKey } from "./common.ts";
import { jiraBody, jiraSites, unwrapped } from "./jira.ts";
import {
  authorFilter,
  collectIssues,
  failurePage,
  issueAssignee,
  issueAuthor,
  IssueInvalidResponse,
  issuePayload,
  mapBounded,
  PAGE_SIZE,
  READ_CONCURRENCY,
  type IssueFilters,
  type IssuePage,
} from "./list-common.ts";

const tool = "searchJiraIssuesUsingJql";
const siteLimit = 12;

/** Sites parsed from the resource list; enough to count omitted sites exactly below this bound. */
const siteScan = 256;
const fields = ["summary", "description", "created", "updated", "assignee", "creator", "status", "priority"];
const accountId = /^[a-z\d:_-]{1,128}$/i;

export const jiraSupportedFilters = [
  "state",
  "query",
  "assignee:me",
  "assignee:user",
  "assignee:unassigned",
  "author:me",
  "author:user",
];

/** `creator` is the author contract; the reporter can differ from the creator. */
function creatorClause(filter: string | undefined) {
  const author = authorFilter(filter);

  if (author.kind === "me") return "creator = currentUser()";

  if (author.kind === "all") return "";

  if (!accountId.test(author.key)) throw new IssueFilterUnsupported(["author"]);

  return `creator = ${JSON.stringify(author.key)}`;
}

function jql(filters: IssueFilters, exact = false) {
  const { state, assignee, query } = filters;

  if (state === "unknown") throw new IssueFilterUnsupported(["state"]);
  const user = assignee.startsWith("user:") ? assignee.slice(5) : "";

  if (user && !accountId.test(user)) throw new IssueFilterUnsupported(["assignee"]);

  const condition = Match.value(state).pipe(
    Match.when("open", () => 'statusCategory in ("To Do", "In Progress")'),
    Match.when("closed", () => 'statusCategory = "Done"'),
    Match.orElse(() => ""),
  );

  const owner = Match.value(assignee).pipe(
    Match.when("me", () => "assignee = currentUser()"),
    Match.when("unassigned", () => "assignee is EMPTY"),
    Match.orElse(() => (user ? `assignee = ${JSON.stringify(user)}` : "")),
  );

  const phrase = query.replace(/\p{Cc}/gu, " ").replace(/[\x22\\]/g, "\\$&");

  const search = exact
    ? `key = ${JSON.stringify(query.toUpperCase())}`
    : query
      ? `text ~ ${JSON.stringify(`"${phrase}"`)}`
      : "";

  const clauses = [condition, owner, creatorClause(filters.author), search].filter(Boolean).join(" AND ");

  // Jira's enhanced search endpoint requires a restriction even for the unfiltered issue list.
  return `${clauses || 'updated >= "1970-01-01"'} ORDER BY updated DESC, key ASC`;
}

function rowOf(value: JsonValue, cloudId: string, origin: URL, viewerIsAuthor: boolean) {
  const row = objectOf(value);
  const id = str(row["id"]);
  const key = str(row["key"]);
  const data = objectOf(row["fields"]);
  const status = objectOf(data["status"]);
  const category = str(objectOf(status["statusCategory"])["key"]).toLowerCase();
  const assignee = objectOf(data["assignee"]);
  const creator = objectOf(data["creator"]);
  const creatorId = str(creator["accountId"]);

  if (!id || !projectKey.test(key)) return;

  const hit = issue(
    key,
    str(data["summary"]),
    new URL(`/browse/${key}`, origin),
    jiraBody(data["description"]),
    str(status["name"]),
  );

  return (
    hit && {
      ...hit,
      canonicalKey: `jira:${cloudId.toLowerCase()}:${id}`,
      priority: issueLabel(str(objectOf(data["priority"])["name"]) || str(data["priority"])),
      created: str(data["created"]),
      updated: str(data["updated"]),
      state:
        category === "done"
          ? ("closed" as const)
          : ["new", "indeterminate"].includes(category)
            ? ("open" as const)
            : ("unknown" as const),
      ...issueAssignee(str(assignee["accountId"]), str(assignee["displayName"])),
      ...(accountId.test(creatorId) && issueAuthor(creatorId, str(creator["displayName"]))),
      // A scoped `creator = currentUser()` query proves authorship even when the creator stays hidden.
      ...(viewerIsAuthor && { viewerIsAuthor }),
    }
  );
}

export async function readJiraIssueSites(reader: IssueReader) {
  const result = await reader.call("getAccessibleAtlassianResources", {});

  return jiraSites(issuePayload(result), undefined, siteScan);
}

export const visibleJiraSites = (sites: ReadonlyMap<string, URL>) => [...sites].slice(0, siteLimit);

function readJiraQuery(reader: IssueReader, cloudId: string, jql: string, cursor: string) {
  return reader
    .call(tool, {
      cloudId,
      jql,
      fields,
      maxResults: PAGE_SIZE,
      ...(cursor && { nextPageToken: cursor }),
    })
    .then(issuePayload)
    .then((value) => {
      const page = objectOf(unwrapped(value));
      const items = objectOf(page["issues"])["nodes"] ?? page["issues"];

      if (!isJsonArray(items)) throw new IssueInvalidResponse();

      return { page, items };
    });
}

interface JiraSiteRead {
  cloudId: string;
  url: URL;
  textQuery: string;
  keyQuery: string;
  viewerIsAuthor: boolean;
}

function readJiraSite(reader: IssueReader, site: JiraSiteRead, now: () => number) {
  const { cloudId, url, textQuery, keyQuery, viewerIsAuthor } = site;
  let query = keyQuery || textQuery;

  return collectIssues(
    async (cursor) => {
      const read = () => readJiraQuery(reader, cloudId, query, cursor);
      let response;

      if (!cursor && keyQuery) {
        response = await read().catch((cause) => {
          if (cause instanceof McpFailure && [400, 404].includes(cause.status)) return;
          throw cause;
        });

        if (!response?.items.length) {
          query = textQuery;
          response = await read();
        }
      } else response = await read();

      const { items, page } = response;
      const next = reader.supports(tool, "nextPageToken", "string") ? str(page["nextPageToken"]) : "";
      const total = page["total"];

      return {
        items: items.slice(0, PAGE_SIZE).flatMap((row) => rowOf(row, cloudId, url, viewerIsAuthor) ?? []),
        next,
        complete:
          items.length <= PAGE_SIZE &&
          (page["isLast"] === true || (!cursor && Predicate.isNumber(total) && total <= items.length)),
      };
    },
    now,
    url.hostname,
  );
}

/**
 * Cloud-specific JQL runs per site with at most two reads in flight, so a failed site cannot suppress
 * the others. Pages keep the site order; sites beyond the cap are reported once with their count.
 */
export async function jiraIssuePages(reader: IssueReader, filters: IssueFilters, now: () => number) {
  const textQuery = jql(filters);
  const keyQuery = projectKey.test(filters.query) ? jql(filters, true) : "";
  const viewerIsAuthor = authorFilter(filters.author).kind === "me";
  const sites = await readJiraIssueSites(reader);
  const visible = visibleJiraSites(sites);

  const pages: IssuePage[] = await mapBounded(visible, READ_CONCURRENCY, async ([cloudId, url]) => {
    const page = await readJiraSite(reader, { cloudId, url, textQuery, keyQuery, viewerIsAuthor }, now).catch((cause) =>
      failurePage(cause instanceof Error ? cause : undefined, now(), url.hostname),
    );

    return {
      ...page,
      tenant: { tenantKey: cloudId, tenantLabel: url.hostname },
      supportedFilters: jiraSupportedFilters,
    };
  });

  if (sites.size > siteLimit) {
    const omittedCount = sites.size < siteScan ? sites.size - siteLimit : undefined;

    pages.push({
      items: [],
      state: "partial",
      diagnostics: [diagnostic("site_limit", { unit: "sites", affectedCount: siteLimit, omittedCount })],
    });
  }

  return pages;
}
