import { isJsonArray } from "@canopy/domain/json";
import {
  githubAssignee,
  githubIssueQuery,
  githubIssueRepository,
  githubIssueRow,
  githubRepoBatches,
} from "../connectors/issue-providers/github-list.ts";
import { collectIssues, issuePage, PAGE_SIZE, type IssueFilters } from "../connectors/issue-providers/list-common.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import type { GitHubAccounts } from "./accounts.ts";
import {
  issueRepositoryIdentities,
  validIssueRepository,
  verifyIssueRepository,
  type IssueRepository,
} from "./issue-repository-identities.ts";
import { digest } from "./read-scope.ts";
import { Predicate } from "effect";

export interface NativeIssueAccount {
  id: string;
  login: string;
  repositories: IssueRepository[];
}

interface NativeIssueRead {
  github: GitHubAccounts;
  account: string;
  filters: IssueFilters;
  assignee: string;
  check: () => Promise<void>;
  signal: AbortSignal;
}

export async function nativeIssuePages(
  github: GitHubAccounts,
  account: NativeIssueAccount,
  filters: IssueFilters,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  if (filters.state === "unknown") return [issuePage([])];

  const assignee = githubAssignee(filters.assignee, account.login);
  const input = { github, account: account.id, filters, assignee, check, signal };
  const scoped = account.repositories.filter((repo) => validIssueRepository(repo.name));

  const identified =
    scoped.length > 1
      ? await issueRepositoryIdentities(github, account.id, scoped, check, signal).catch(() => undefined)
      : undefined;

  const accessible = identified ? scoped.filter(({ name }) => identified.has(name)) : scoped;

  const pages = filters.query
    ? await readSourcePages(githubRepoBatches(accessible), (batch) => searchBatch(input, batch, !!identified))
    : await readSourcePages(accessible, (repo) => readRepository(input, repo, !!identified));

  if (accessible.length !== account.repositories.length) pages.push(issuePage([], false));

  return pages;
}

function readIssuePage(
  input: NativeIssueRead,
  scope: readonly IssueRepository[],
  path: string,
  params: URLSearchParams,
) {
  return input.github.prs.client.read(input.account, {
    key: `issues:${digest(JSON.stringify([scope, path, String(params)]))}`,
    path: `${path}?${params}`,
    signal: input.signal,
    ttl: 30_000,
    authorize: input.check,
  });
}

function readRepository(input: NativeIssueRead, repo: IssueRepository, identified: boolean) {
  const { github, account, filters, assignee, check, signal } = input;
  let verified = identified;

  return collectIssues(
    async (_, page) => {
      await check();
      signal.throwIfAborted();

      const params = new URLSearchParams({
        per_page: String(PAGE_SIZE),
        page: String(page),
        state: filters.state,
        sort: "updated",
        direction: "desc",
      });

      if (assignee) params.set("assignee", assignee);

      const result = await readIssuePage(input, [repo], `/repos/${repo.name}/issues`, params);
      const items = result.payload?.["items"];

      if (!isJsonArray(items)) throw new Error("Invalid GitHub issue response");

      const hits = items.slice(0, PAGE_SIZE).flatMap((raw) => githubIssueRow(raw, repo.name, assignee, repo.id) ?? []);

      if (hits.length && !verified) {
        await verifyIssueRepository(github, account, repo, check, signal);
        verified = true;
      }

      return { items: hits, next: String(page + 1), complete: items.length < PAGE_SIZE };
    },
    () => github.http.now(),
  );
}

async function searchBatch(input: NativeIssueRead, repositories: readonly IssueRepository[], identified: boolean) {
  const { github, account, filters, assignee, check, signal } = input;
  const query = githubIssueQuery(repositories.map(({ name }) => `repo:${name}`).join(" "), filters, assignee);
  const scoped = new Map(repositories.map((repo) => [repo.name, repo]));
  const verified = new Set(identified ? scoped.keys() : []);
  const denied = new Set<string>();

  const result = await collectIssues(
    async (_, page) => {
      await check();
      signal.throwIfAborted();

      const params = new URLSearchParams({ q: query, per_page: String(PAGE_SIZE), page: String(page) });
      const result = await readIssuePage(input, repositories, "/search/issues", params);
      const data = result.payload;
      const items = data?.["items"];
      const total = data?.["total_count"];

      if (!isJsonArray(items)) throw new Error("Invalid GitHub issue search");

      const rows = items.slice(0, PAGE_SIZE).flatMap((raw) => {
        const repository = githubIssueRepository(raw);
        const repo = repository && scoped.get(repository);

        return repo ? (githubIssueRow(raw, repo.name, assignee, repo.id) ?? []) : [];
      });

      for (const [name, repo] of scoped) {
        if (verified.has(name) || denied.has(name) || !rows.some((row) => row.repository === name)) continue;

        const allowed = await verifyIssueRepository(github, account, repo, check, signal).then(
          () => true,
          () => false,
        );

        if (allowed) verified.add(name);
        else denied.add(name);
      }

      return {
        items: rows.filter((row) => row.repository && verified.has(row.repository)),
        next: String(page + 1),
        complete:
          data?.["incomplete_results"] !== true &&
          Predicate.isNumber(total) &&
          total <= (page - 1) * PAGE_SIZE + items.length,
      };
    },
    () => github.http.now(),
  );

  return denied.size && result.state === "ready" ? issuePage(result.items, false) : result;
}
