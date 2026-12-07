import { Predicate } from "effect";
import { githubMentionTarget, parseIssueUrl } from "@canopy/domain";
import { isJsonArray, listOf, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { githubMention } from "./github.ts";
import {
  collectIssues,
  issueAssignee,
  issuePage,
  issuePayload,
  PAGE_SIZE,
  stringOrNumber,
  type IssueFilters,
  type ListedIssue,
} from "./list-common.ts";

const tool = "search_issues";
export const githubLogin = /^[a-z\d][a-z\d-]{0,38}$/i;
export const githubRepository = /^[a-z\d][\w.-]{0,99}\/[\w.-]{1,100}$/i;

export function githubAssignee(filter: string, login: string) {
  if (!filter) return "";

  if (filter === "unassigned") return "none";

  const user = filter === "me" ? login : filter.slice(5);

  if (!githubLogin.test(user) || user.toLowerCase() === "none") throw new IssueFilterUnsupported();

  return user;
}

export function githubIssueQuery(scope: string, filters: IssueFilters, assignee: string) {
  const tokens = filters.query.match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];

  if (filters.query && !tokens.length) throw new IssueFilterUnsupported();

  return [
    "is:issue",
    scope,
    filters.state === "all" ? "" : `is:${filters.state}`,
    assignee === "none" ? "no:assignee" : assignee ? `assignee:${assignee}` : "",
    tokens.length ? `"${tokens.join(" ")}" in:title,body` : "",
    "sort:updated-desc",
  ]
    .filter(Boolean)
    .join(" ");
}

/** GitHub excludes qualifiers from its 256-character search term limit. Bound the qualifiers too. */
export function githubRepoBatches<Repo extends { name: string }>(repositories: readonly Repo[]) {
  const batches: Repo[][] = [];
  let batch: Repo[] = [];
  let length = 0;

  for (const repository of repositories) {
    const size = repository.name.length + " repo:".length;

    if (batch.length && length + size > 256) {
      batches.push(batch);
      batch = [];
      length = 0;
    }

    batch.push(repository);
    length += size;
  }

  if (batch.length) batches.push(batch);

  return batches;
}

export function githubIssueRepository(raw: JsonValue) {
  const url = parseIssueUrl(str(objectOf(raw)["html_url"]));
  const target = url && githubMentionTarget(url);

  return url?.origin === "https://github.com" && target && !target.pullRequest
    ? target.repository.toLowerCase()
    : undefined;
}

export function githubIssueRow(
  raw: JsonValue,
  repository: string,
  assigneeFilter: string,
  repositoryId?: string,
  requireAssignees = false,
): ListedIssue | undefined {
  const row = objectOf(raw);

  if (row["pull_request"] != null || row["type"] === "PullRequest" || row["__typename"] === "PullRequest") return;
  const url = parseIssueUrl(str(row["html_url"]));
  const target = url && githubMentionTarget(url);
  const number = row["number"];

  if (!target || target.pullRequest || url?.origin !== "https://github.com" || !Predicate.isNumber(number)) return;
  const repo = target.repository.toLowerCase();
  const status = str(row["state"]).toLowerCase();

  const match = githubMention(
    { number, url: url.href, title: str(row["title"]), body: str(row["body"]), state: status },
    "issue",
    { repository, origin: "https://github.com" },
  );

  if (!match) return;

  if (requireAssignees && assigneeFilter && row["assignee"] === undefined && row["assignees"] === undefined)
    throw new IssueFilterUnsupported();

  const assignees = listOf(row["assignees"]);
  const primary = row["assignee"] ?? assignees[0];

  const assigned = [primary, ...assignees].flatMap((person) => {
    const login = str(objectOf(person)["login"]).toLowerCase();

    return login ? [login] : [];
  });

  if (
    assigneeFilter === "none" &&
    (assigned.length || (row["assignee"] === undefined && row["assignees"] === undefined))
  )
    return;

  if (assigneeFilter && assigneeFilter !== "none" && !assigned.includes(assigneeFilter.toLowerCase())) return;
  const assignee = objectOf(primary);
  const reportedId = stringOrNumber(objectOf(row["repository"])["id"]) || stringOrNumber(row["repository_id"]);

  if (repositoryId && reportedId && repositoryId !== reportedId) return;

  const id = repositoryId || reportedId;

  return {
    ...match,
    url: `https://github.com/${repo}/issues/${number}`,
    repository: repo,
    ...(id && { repositoryId: id }),
    canonicalKey: `github:github.com:${id || repo}:${number}`,
    state: status === "open" || status === "closed" ? status : "unknown",
    updated: str(row["updated_at"]),
    ...issueAssignee(str(assignee["login"])),
  };
}

export async function githubMcpIssuePage(
  reader: IssueReader,
  filters: IssueFilters,
  repositories: readonly string[],
  allowIdentityScope: boolean,
  now: () => number,
) {
  if (filters.state === "unknown") return issuePage([]);

  const scoped = repositories.filter(
    (repo) => githubRepository.test(repo) && !repo.endsWith("/.") && !repo.endsWith("/.."),
  );

  const catalogNeedsLogin = allowIdentityScope && !scoped.length;
  let login = "";

  if (catalogNeedsLogin || filters.assignee === "me") {
    const data = await reader
      .call("get_me", {})
      .then(issuePayload)
      .catch(() => undefined);

    login = str(objectOf(data)["login"]);

    if (!githubLogin.test(login)) {
      if (filters.assignee === "me") throw new IssueFilterUnsupported();

      return { items: [], state: "unsupported" };
    }
  }

  if (!scoped.length && !catalogNeedsLogin) return issuePage([]);
  const scope = scoped.length ? scoped.map((repo) => `repo:${repo}`).join(" ") : `user:${login}`;
  const assignee = githubAssignee(filters.assignee, login);
  const query = githubIssueQuery(scope, filters, assignee);
  const hasPage = reader.supports(tool, "page", "number");

  return collectIssues(async (cursor, index) => {
    const data = objectOf(
      issuePayload(
        await reader.call(tool, {
          query,
          ...(reader.supports(tool, "perPage", "number") && { perPage: PAGE_SIZE }),
          ...(cursor && { page: index }),
        }),
      ),
    );

    const items = data["items"];
    const total = data["total_count"];

    if (!isJsonArray(items)) throw new Error("Invalid GitHub issue search");

    return {
      items: items.slice(0, PAGE_SIZE).flatMap((raw) => {
        const repo = githubIssueRepository(raw);
        const inScope = repo && (scoped.length ? scoped.includes(repo) : repo.split("/")[0] === login.toLowerCase());

        return repo && inScope ? (githubIssueRow(raw, repo, assignee, undefined, true) ?? []) : [];
      }),
      next: hasPage && items.length ? String(index + 1) : "",
      complete:
        items.length <= PAGE_SIZE &&
        data["incomplete_results"] !== true &&
        Predicate.isNumber(total) &&
        total <= (index - 1) * (reader.supports(tool, "perPage", "number") ? PAGE_SIZE : 30) + items.length,
    };
  }, now);
}
