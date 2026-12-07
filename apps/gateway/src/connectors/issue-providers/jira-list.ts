import { Match, Predicate } from "effect";
import { isJsonArray, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { McpFailure } from "../../bots/mcp-errors.ts";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { issue, projectKey } from "./common.ts";
import { jiraBody, jiraSites, unwrapped } from "./jira.ts";
import {
  issueAssignee,
  collectIssues,
  issuePayload,
  PAGE_SIZE,
  type IssueFilters,
  type IssuePage,
} from "./list-common.ts";

const tool = "searchJiraIssuesUsingJql";
const siteLimit = 12;
const fields = ["summary", "description", "updated", "assignee", "status"];

function jql(filters: IssueFilters, exact = false) {
  const { state, assignee, query } = filters;

  if (state === "unknown") throw new IssueFilterUnsupported();
  const user = assignee.startsWith("user:") ? assignee.slice(5) : "";

  if (user && !/^[a-z\d:_-]{1,128}$/i.test(user)) throw new IssueFilterUnsupported();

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

  const clauses = [condition, owner, search].filter(Boolean).join(" AND ");

  // Jira's enhanced search endpoint requires a restriction even for the unfiltered issue list.
  return `${clauses || 'updated >= "1970-01-01"'} ORDER BY updated DESC, key ASC`;
}

function rowOf(value: JsonValue, cloudId: string, origin: URL) {
  const row = objectOf(value);
  const id = str(row["id"]);
  const key = str(row["key"]);
  const data = objectOf(row["fields"]);
  const status = objectOf(data["status"]);
  const category = str(objectOf(status["statusCategory"])["key"]).toLowerCase();
  const assignee = objectOf(data["assignee"]);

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
      updated: str(data["updated"]),
      state:
        category === "done"
          ? ("closed" as const)
          : ["new", "indeterminate"].includes(category)
            ? ("open" as const)
            : ("unknown" as const),
      ...issueAssignee(str(assignee["accountId"]), str(assignee["displayName"])),
    }
  );
}

export async function readJiraIssueSites(reader: IssueReader) {
  const result = await reader.call("getAccessibleAtlassianResources", {});

  return jiraSites(issuePayload(result), undefined, siteLimit + 1);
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

      if (!isJsonArray(items)) throw new Error("Invalid Jira issue list");

      return { page, items };
    });
}

function readJiraSite(
  reader: IssueReader,
  cloudId: string,
  url: URL,
  textQuery: string,
  keyQuery: string,
  now: () => number,
) {
  let query = keyQuery || textQuery;

  return collectIssues(async (cursor) => {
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
      items: items.slice(0, PAGE_SIZE).flatMap((row) => rowOf(row, cloudId, url) ?? []),
      next,
      complete:
        items.length <= PAGE_SIZE &&
        (page["isLast"] === true || (!cursor && Predicate.isNumber(total) && total <= items.length)),
    };
  }, now);
}

export async function jiraIssuePages(reader: IssueReader, filters: IssueFilters, now: () => number) {
  const textQuery = jql(filters);
  const keyQuery = projectKey.test(filters.query) ? jql(filters, true) : "";
  // Cloud-specific JQL is issued separately, so a failed site cannot suppress the other sites.
  const sites = await readJiraIssueSites(reader);
  const pages: IssuePage[] = [];

  for (const [cloudId, url] of visibleJiraSites(sites)) {
    const page = await readJiraSite(reader, cloudId, url, textQuery, keyQuery, now);

    pages.push({ ...page, tenant: { tenantKey: cloudId, tenantLabel: url.hostname } });
  }

  if (sites.size > siteLimit) pages.push({ items: [], state: "partial" });

  return pages;
}
