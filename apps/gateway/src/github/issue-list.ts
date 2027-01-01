import { isJsonArray, objectOf } from "@canopy/domain/json";
import { Predicate } from "effect";
import {
  githubAssignee,
  githubAuthor,
  githubIssueQuery,
  githubIssueRepository,
  githubIssueRow,
  githubRepoBatches,
} from "../connectors/issue-providers/github-list.ts";
import {
  collectIssues,
  combineIssuePages,
  failurePage,
  issuePage,
  MAX_PAGES,
  PAGE_SIZE,
  type IssueFilters,
  type IssuePage,
  type ListedIssue,
} from "../connectors/issue-providers/list-common.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { cachedRepositoryPages } from "./module-list-cache.ts";
import type { RepositoryBatch } from "./module-repository-batch.ts";
import type { GitHubAccounts } from "./accounts.ts";
import { waitForRead } from "./client.ts";
import { GitHubHttpFailure, githubDiagnosticReason, repositoryDenied } from "./http-failure.ts";
import { issueBrowseFields, issueBrowseSlice, issueBrowseTypes, issueBrowseVariables } from "./issue-query.ts";
import {
  issueRepositoryIdentities,
  issuesDisabled,
  validIssueRepository,
  verifyIssueRepository,
  type IssueRepository,
} from "./issue-repository-identities.ts";

export interface NativeIssueAccount {
  id: string;
  login: string;
  repositories: IssueRepository[];
}

interface NativeIssueRead {
  github: GitHubAccounts;
  account: NativeIssueAccount;
  filters: IssueFilters;
  assignee: string;
  author: string;
  check: () => Promise<void>;
  signal: AbortSignal;
  force: boolean;
  background: boolean;
}

const now = (input: NativeIssueRead) => input.github.http.now();

/** One page per source; per-repository causes stay in its diagnostics with the repository as subject. */
export async function nativeIssuePages(
  github: GitHubAccounts,
  account: NativeIssueAccount,
  filters: IssueFilters,
  check: () => Promise<void>,
  signal: AbortSignal,
  force = false,
  background = false,
): Promise<IssuePage> {
  if (filters.state === "unknown") return issuePage([]);

  const input: NativeIssueRead = {
    github,
    account: { ...account, repositories: account.repositories.filter((repo) => validIssueRepository(repo.name)) },
    filters,
    assignee: githubAssignee(filters.assignee, account.login),
    author: githubAuthor(filters.author, account.login),
    check,
    signal,
    force,
    background,
  };

  if (!input.account.repositories.length) return issuePage([]);

  if (filters.query)
    return combineIssuePages(
      await readSourcePages(githubRepoBatches(input.account.repositories), (batch) => searchBatch(input, batch)),
    );

  if (input.assignee === "none")
    return combineIssuePages(await readSourcePages(input.account.repositories, (repo) => readUnassigned(input, repo)));

  const { row } = await waitForRead(github.access.token(account.id), signal);

  return browse(input, row.revision);
}

interface SavedBrowse {
  oldest: number;
  missing: boolean;
}

/** Rebuild only pages on the current cursor chain. Missing pages never count as a verified empty response. */
export async function savedNativeIssues(
  github: GitHubAccounts,
  account: NativeIssueAccount,
  revision: string,
  filters: IssueFilters,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const assignee = githubAssignee(filters.assignee, account.login);

  if (filters.state === "unknown" || filters.query || assignee === "none") return;

  const saved: SavedBrowse = { oldest: Infinity, missing: false };

  const page = await browse(
    {
      github,
      account,
      filters,
      assignee,
      author: githubAuthor(filters.author, account.login),
      check,
      signal,
      force: false,
      background: false,
    },
    BigInt(revision),
    saved,
  );

  if (!Number.isFinite(saved.oldest) || (saved.missing && !page.items.length)) return;

  return { page, verifiedAt: saved.oldest, incomplete: saved.missing };
}

interface RepositoryProgress {
  repo: IssueRepository;
  items: ListedIssue[];
  diagnostics: SourceDiagnostic[];
  cursor: string;
  seen: Set<string>;
  verifiedAt?: number;
  failure?: IssuePage;
  partial: boolean;
}

function progressPage(progress: RepositoryProgress): IssuePage {
  const { items, diagnostics, failure, partial } = progress;

  if (failure) return { ...failure, items, diagnostics: [...diagnostics, ...(failure.diagnostics ?? [])] };

  return { ...issuePage(items, !partial), ...(diagnostics.length && { diagnostics }) };
}

/** A failure after earlier pages keeps their rows unless access to the repository was lost. */
function fail(input: NativeIssueRead, progress: RepositoryProgress, cause: unknown) {
  const page = failurePage(cause instanceof Error ? cause : undefined, now(input), progress.repo.name);
  const denied = repositoryDenied(githubDiagnosticReason(cause)) || page.state === "reconnect_required";

  if (denied || !progress.items.length) progress.items = [];
  else page.state = page.state === "rate_limited" ? "rate_limited" : "partial";
  progress.failure = page;
}

/** GraphQL browse: up to four repositories per request, every first page before any continuation. */
async function browse(input: NativeIssueRead, accessRevision: bigint, saved?: SavedBrowse): Promise<IssuePage> {
  const { github, account, filters, assignee, author, check, signal, force } = input;
  const viewer = account.login.toLowerCase();

  const progress = account.repositories.map((repo): RepositoryProgress => ({
    repo,
    items: [],
    diagnostics: [],
    cursor: "",
    seen: new Set(),
    partial: false,
  }));

  let pending = progress;

  for (let page = 1; page <= MAX_PAGES && pending.length; page++) {
    let results;

    try {
      const request: RepositoryBatch = {
        accountId: account.id,
        accessRevision,
        scopeKey: "issues:browse:v1",
        operation: "CanopyIssueBrowse",
        fields: issueBrowseFields,
        variableTypes: issueBrowseTypes,
        repositories: pending.map(({ repo, cursor }) => ({
          repositoryId: repo.id,
          repositoryName: repo.name,
          variables: issueBrowseVariables(filters.state, assignee, author, cursor),
          authorize: check,
        })),
        priority: input.background ? "background" : page === 1 ? "listFirstPage" : "continuation",
        signal,
        force,
        ttl: 30_000,
      };

      results = saved
        ? await cachedRepositoryPages(github.prs.client, request)
        : await github.prs.client.readBatch(request);
    } catch (cause) {
      if (saved || page === 1) throw cause;

      // A deadline on a later page keeps every page already read.
      for (const entry of pending) fail(input, entry, cause);
      break;
    }

    const next: RepositoryProgress[] = [];

    for (const [index, entry] of pending.entries()) {
      const result = results[index];

      try {
        if (!result || (saved && result.ok && result.verifiedAt < (entry.verifiedAt ?? 0)))
          throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");

        if (!result.ok) throw result.error;
        const slice = issueBrowseSlice(result.source.payload, { repository: entry.repo, assignee, author, viewer });

        if (saved) {
          saved.oldest = Math.min(saved.oldest, result.verifiedAt);
          entry.verifiedAt = result.verifiedAt;
        }

        entry.items.push(...slice.items);
        entry.diagnostics.push(...slice.diagnostics);

        if (slice.complete) continue;
        entry.partial = true;
        const subject = entry.repo.name;

        if (!slice.next || slice.next.length > 1024 || entry.seen.has(slice.next))
          entry.diagnostics.push(diagnostic("pagination_incomplete", { subject, unit: "pages", affectedCount: page }));
        else if (page === MAX_PAGES)
          entry.diagnostics.push(diagnostic("page_limit", { subject, unit: "pages", affectedCount: MAX_PAGES }));
        else {
          entry.partial = false;
          entry.cursor = slice.next;
          entry.seen.add(slice.next);
          next.push(entry);
        }
      } catch (cause) {
        if (saved) {
          saved.missing = true;
          entry.partial = true;
        } else fail(input, entry, cause);
      }
    }

    pending = next;
  }

  return combineIssuePages(progress.map(progressPage));
}

/**
 * GraphQL cannot express "no assignee" safely, so unassigned issues keep the REST list. A 410 counts as
 * empty only with live proof that this same repository has Issues disabled.
 */
function readUnassigned(input: NativeIssueRead, repo: IssueRepository) {
  const { github, account, filters, author, check, signal } = input;
  let verified = false;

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
        assignee: "none",
      });

      if (author) params.set("creator", author);
      let payload;

      try {
        payload = objectOf(
          await github.prs.client.readUncached(
            account.id,
            {
              path: `/repos/${repo.name}/issues?${params}`,
              repoScope: { repositoryId: repo.id, repositoryName: repo.name },
              priority: input.background ? "background" : page === 1 ? "listFirstPage" : "continuation",
              authorize: check,
            },
            signal,
          ),
        );
      } catch (cause) {
        if (
          cause instanceof GitHubHttpFailure &&
          cause.status === 410 &&
          (await issuesDisabled(github, account.id, repo, check, signal))
        )
          return { items: [], next: "", complete: true };
        throw cause;
      }

      const items = payload["items"];

      if (!isJsonArray(items)) throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");

      const hits = items.slice(0, PAGE_SIZE).flatMap((raw) => {
        const row = githubIssueRow(raw, repo.name, "none", repo.id);

        return row && (!author || row.authorKey === author) ? [row] : [];
      });

      if (hits.length && !verified) {
        await verifyIssueRepository(github, account.id, repo, check, signal);
        verified = true;
      }

      return { items: hits, next: String(page + 1), complete: items.length < PAGE_SIZE };
    },
    () => now(input),
    repo.name,
  );
}

/** Proves the identity of every repository that produced hits before its rows count. */
async function proveRepositories(input: NativeIssueRead, repositories: IssueRepository[]) {
  const { github, account, check, signal } = input;

  if (repositories.length === 1) {
    const [repo] = repositories;

    return verifyIssueRepository(github, account.id, repo!, check, signal).then(
      () => new Map<string, SourceDiagnostic>(),
      (cause: unknown) => {
        const reason = githubDiagnosticReason(cause);

        if (repositoryDenied(reason)) return new Map([[repo!.name, diagnostic(reason, { subject: repo!.name })]]);
        throw cause;
      },
    );
  }

  return issueRepositoryIdentities(github, account.id, repositories, check, signal);
}

/** Full-text search over a bounded `repo:` batch. Search has its own budget and may be incomplete. */
async function searchBatch(input: NativeIssueRead, repositories: readonly IssueRepository[]) {
  const { github, account, filters, assignee, author, check, signal } = input;
  const query = githubIssueQuery(repositories.map(({ name }) => `repo:${name}`).join(" "), filters, assignee, author);
  const scoped = new Map(repositories.map((repo) => [repo.name, repo]));
  const verified = new Set<string>();
  const failures = new Map<string, SourceDiagnostic>();
  const viewer = account.login.toLowerCase();

  const result = await collectIssues(
    async (_, page) => {
      await check();
      signal.throwIfAborted();

      const params = new URLSearchParams({ q: query, per_page: String(PAGE_SIZE), page: String(page) });

      const data = objectOf(
        await github.prs.client.readUncached(
          account.id,
          {
            path: `/search/issues?${params}`,
            priority: input.background ? "background" : page === 1 ? "listFirstPage" : "continuation",
            authorize: check,
          },
          signal,
        ),
      );

      const items = data["items"];
      const total = data["total_count"];

      if (!isJsonArray(items)) throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");

      const rows = items.slice(0, PAGE_SIZE).flatMap((raw) => {
        const repository = githubIssueRepository(raw);
        const repo = repository && scoped.get(repository);
        const row = repo && githubIssueRow(raw, repo.name, assignee, repo.id);

        if (!row || (author && row.authorKey && row.authorKey !== author)) return [];
        const mine = row.authorKey ? row.authorKey === viewer : author === viewer || undefined;

        return [mine === undefined ? row : { ...row, viewerIsAuthor: mine }];
      });

      const unproven = [...scoped.values()].filter(
        ({ name }) => !verified.has(name) && !failures.has(name) && rows.some((row) => row.repository === name),
      );

      if (unproven.length) {
        const failed = await proveRepositories(input, unproven);

        for (const { name } of unproven) {
          const cause = failed.get(name);

          if (cause) failures.set(name, cause);
          else verified.add(name);
        }
      }

      const incomplete = data["incomplete_results"] === true;

      return {
        items: rows.filter((row) => row.repository && verified.has(row.repository)),
        next: String(page + 1),
        // Incomplete results end the read; later pages would not make the index complete.
        complete: incomplete || (Predicate.isNumber(total) && total <= (page - 1) * PAGE_SIZE + items.length),
        ...(incomplete && { diagnostics: [diagnostic("search_incomplete", { unit: "pages", affectedCount: page })] }),
      };
    },
    () => now(input),
  );

  const diagnostics = [...(result.diagnostics ?? []), ...failures.values()];

  const incomplete = failures.size || diagnostics.some(({ reason }) => reason === "search_incomplete");

  return {
    ...result,
    state: incomplete && result.state === "ready" ? "partial" : result.state,
    ...(diagnostics.length && { diagnostics }),
  };
}
