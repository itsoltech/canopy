import { Predicate } from "effect";
import { githubMentionTarget, parseIssueUrl } from "@canopy/domain";
import { isJsonArray, listOf, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { diagnostic } from "../../module-lists/diagnostics.ts";
import { IssueFilterUnsupported, type IssueReader } from "../issue-read-transport.ts";
import { githubMention } from "./github.ts";
import {
  authorFilter,
  collectIssues,
  combineIssuePages,
  issueAssignee,
  issueAuthor,
  IssueInvalidResponse,
  issuePage,
  issuePayload,
  mapBounded,
  PAGE_SIZE,
  READ_CONCURRENCY,
  stringOrNumber,
  type IssueFilters,
  type IssuePage,
  type ListedIssue,
} from "./list-common.ts";

const tool = "search_issues";
export const githubLogin = /^[a-z\d][a-z\d-]{0,38}$/i;
export const githubRepository = /^[a-z\d][\w.-]{0,99}\/[\w.-]{1,100}$/i;

export function githubAssignee(filter: string, login: string) {
  if (!filter) return "";

  if (filter === "unassigned") return "none";

  const user = filter === "me" ? login : filter.slice(5);

  if (!githubLogin.test(user) || user.toLowerCase() === "none") throw new IssueFilterUnsupported(["assignee"]);

  return user;
}

/** Resolves the author filter to a validated login. `me` needs the verified viewer login of this source. */
export function githubAuthor(filter: string | undefined, login: string) {
  const author = authorFilter(filter);

  if (author.kind === "all") return "";
  const user = author.kind === "me" ? login : author.key;

  if (!githubLogin.test(user)) throw new IssueFilterUnsupported(["author"]);

  return user.toLowerCase();
}

export function githubIssueQuery(scope: string, filters: IssueFilters, assignee: string, author = "") {
  const tokens = filters.query.match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];

  if (filters.query && !tokens.length) throw new IssueFilterUnsupported(["query"]);

  return [
    "is:issue",
    scope,
    filters.state === "all" ? "" : `is:${filters.state}`,
    assignee === "none" ? "no:assignee" : assignee ? `assignee:${assignee}` : "",
    author ? `author:${author}` : "",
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
    throw new IssueFilterUnsupported(["assignee"]);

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
  const author = str(objectOf(row["user"])["login"]);

  return {
    ...match,
    url: `https://github.com/${repo}/issues/${number}`,
    repository: repo,
    repositoryName: repo,
    ...(id && { repositoryId: id }),
    ...(repositoryId && { repositoryKey: repositoryId }),
    ...(githubLogin.test(author) && issueAuthor(author.toLowerCase(), author)),
    canonicalKey: `github:github.com:${id || repo}:${number}`,
    state: status === "open" || status === "closed" ? status : "unknown",
    created: str(row["created_at"]),
    updated: str(row["updated_at"]),
    ...issueAssignee(str(assignee["login"])),
  };
}

const githubFilters = ["state", "query", "repository", "assignee:unassigned", "assignee:user", "author:user"];

interface GitHubSearch {
  query: string;
  assignee: string;
  /** Lowercase login from the author filter. */
  author: string;
  /** Lowercase verified viewer login, or empty. */
  viewer: string;
  inScope: (repository: string) => boolean;
}

async function githubViewer(reader: IssueReader) {
  if (!reader.has("get_me")) return "";

  const data = await reader
    .call("get_me", {})
    .then(issuePayload)
    .catch(() => undefined);

  const login = str(objectOf(data)["login"]);

  return githubLogin.test(login) ? login : "";
}

function mcpRow(raw: JsonValue, search: GitHubSearch) {
  const repo = githubIssueRepository(raw);
  const row = repo && search.inScope(repo) ? githubIssueRow(raw, repo, search.assignee, undefined, true) : undefined;

  // The author qualifier applies upstream; a disclosed author that differs is still excluded.
  if (!row || (search.author && row.authorKey && row.authorKey !== search.author)) return [];
  const { viewer, author } = search;

  const viewerIsAuthor =
    viewer && row.authorKey ? row.authorKey === viewer : viewer && author === viewer ? true : undefined;

  return [{ ...row, ...(viewerIsAuthor !== undefined && { viewerIsAuthor }) }];
}

function readSearch(reader: IssueReader, search: GitHubSearch, now: () => number) {
  const perPage = reader.supports(tool, "perPage", "number");
  const hasPage = reader.supports(tool, "page", "number");

  return collectIssues(async (cursor, index) => {
    const data = objectOf(
      issuePayload(
        await reader.call(tool, {
          query: search.query,
          ...(perPage && { perPage: PAGE_SIZE }),
          ...(cursor && { page: index }),
        }),
      ),
    );

    const items = data["items"];
    const total = data["total_count"];

    if (!isJsonArray(items)) throw new IssueInvalidResponse();
    const incomplete = data["incomplete_results"] === true;

    return {
      items: items.slice(0, PAGE_SIZE).flatMap((raw) => mcpRow(raw, search)),
      next: hasPage && items.length ? String(index + 1) : "",
      complete:
        items.length <= PAGE_SIZE &&
        !incomplete &&
        Predicate.isNumber(total) &&
        total <= (index - 1) * (perPage ? PAGE_SIZE : 30) + items.length,
      ...(incomplete && { diagnostics: [diagnostic("search_incomplete", { unit: "pages", affectedCount: 1 })] }),
    };
  }, now);
}

function withViewer(page: IssuePage, login: string, supportsViewer: boolean): IssuePage {
  return {
    ...page,
    supportedFilters: [...githubFilters, ...(supportsViewer ? ["assignee:me", "author:me"] : [])],
    ...(login && { viewerKey: login.toLowerCase(), viewerLabel: login }),
  };
}

/**
 * Searches the verified repositories in bounded `repo:` batches, or the viewer's own scope for an
 * unscoped catalogue. A batch never widens its scope; rows outside it are discarded.
 */
export async function githubMcpIssuePage(
  reader: IssueReader,
  filters: IssueFilters,
  repositories: readonly string[],
  allowIdentityScope: boolean,
  now: () => number,
): Promise<IssuePage> {
  const supportsViewer = reader.has("get_me");

  if (filters.state === "unknown") return withViewer(issuePage([]), "", supportsViewer);

  const scoped = repositories.filter(
    (repo) => githubRepository.test(repo) && !repo.endsWith("/.") && !repo.endsWith("/.."),
  );

  const catalogNeedsLogin = allowIdentityScope && !scoped.length;
  const authorMe = authorFilter(filters.author).kind === "me";
  const login = catalogNeedsLogin || filters.assignee === "me" || authorMe ? await githubViewer(reader) : "";

  if (!login) {
    if (filters.assignee === "me") throw new IssueFilterUnsupported(["assignee"]);

    if (authorMe) throw new IssueFilterUnsupported(["author"]);

    if (catalogNeedsLogin)
      return withViewer({ items: [], state: "unsupported", diagnostics: [diagnostic("viewer_unknown")] }, "", false);
  }

  if (!scoped.length && !catalogNeedsLogin) return withViewer(issuePage([]), login, supportsViewer);
  const assignee = githubAssignee(filters.assignee, login);
  const author = githubAuthor(filters.author, login);
  const viewer = login.toLowerCase();

  const searches: GitHubSearch[] = scoped.length
    ? githubRepoBatches(scoped.map((name) => ({ name }))).map((batch) => {
        const names = new Set(batch.map(({ name }) => name));
        const scope = batch.map(({ name }) => `repo:${name}`).join(" ");

        return {
          query: githubIssueQuery(scope, filters, assignee, author),
          assignee,
          author,
          viewer,
          inScope: (repo) => names.has(repo),
        };
      })
    : [
        {
          query: githubIssueQuery(`user:${login}`, filters, assignee, author),
          assignee,
          author,
          viewer,
          inScope: (repo) => repo.split("/")[0] === viewer,
        },
      ];

  const pages = await mapBounded(searches, READ_CONCURRENCY, (search) => readSearch(reader, search, now));

  return withViewer(combineIssuePages(pages), login, supportsViewer);
}
