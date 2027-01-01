import type { GitHubAccounts } from "../github/accounts.ts";
import { MODULE_PAGE_MAX_AGE_MS } from "../github/module-list-cache.ts";
import { waitForRead } from "../github/client.ts";
import { nativeIssuePages, savedNativeIssues } from "../github/issue-list.ts";
import { changedModuleList } from "../module-lists/snapshot.ts";
import { diagnostic } from "../module-lists/diagnostics.ts";
import { RepositoryFence, type SavedIssueFences } from "./issue-list-fences.ts";
import type { IssueListFilters } from "./issue-list-filters.ts";
import type { IssueAccess } from "./issue-list-validation.ts";
import { githubMcpIssuePage } from "./issue-providers/github-list.ts";
import { jiraIssuePages } from "./issue-providers/jira-list.ts";
import { linearIssuePages } from "./issue-providers/linear-list.ts";
import { combineIssuePages, MAX_REPOSITORIES, type IssuePage } from "./issue-providers/list-common.ts";
import { withIssueReader } from "./issue-read-transport.ts";
import { issueScopeRevision, type IssueScope, type IssueSource } from "./owner-issue-sources.ts";

export function hasSourceRotations(before: IssueScope, after: IssueScope, github: GitHubAccounts) {
  return (
    issueScopeRevision(before, false) === issueScopeRevision(after, false) &&
    before.sources.every((source, i) => {
      const current = after.sources[i];

      return (
        current &&
        (current.revision === source.revision ||
          (source.source.kind === "native" &&
            github.access.rotated(source.source.accountId, source.revision, current.revision)))
      );
    })
  );
}

export function sourceFingerprint(entry: IssueSource) {
  return JSON.stringify([entry.source, entry.status, entry.login, entry.repositories, entry.selectedProjects]);
}

const nativeFilters = [
  "state",
  "query",
  "repository",
  "assignee:me",
  "assignee:user",
  "assignee:unassigned",
  "author:me",
  "author:user",
];

export interface IssueSourceRead {
  owner: string;
  entry: IssueSource;
  filters: IssueListFilters;
  allProjects: boolean;
  check: () => Promise<void>;
  signal: AbortSignal;
  force: boolean;
  background: boolean;
}

/** Provider and repository selection happen before any source or repository cap. */
export function narrowIssueSource(entry: IssueSource, filters: IssueListFilters): IssueSource | undefined {
  if (filters.provider && entry.source.provider !== filters.provider) return undefined;

  if (!filters.repository) return entry;
  const repositories = entry.repositories.filter((repo) => repo.name === filters.repository);

  return repositories.length ? { ...entry, repositories } : undefined;
}

function repositoryLimit(total: number): IssuePage[] {
  if (total <= MAX_REPOSITORIES) return [];

  return [
    {
      items: [],
      state: "partial",
      diagnostics: [
        diagnostic("repository_limit", {
          unit: "repositories",
          affectedCount: MAX_REPOSITORIES,
          omittedCount: total - MAX_REPOSITORIES,
        }),
      ],
    },
  ];
}

/** Joins the streams of one source and keeps its viewer and advisory filters. */
export function combineSourcePages(pages: readonly IssuePage[]): IssuePage {
  const combined = combineIssuePages(pages);
  const viewer = pages.find((page) => page.viewerKey);
  const supportedFilters = pages.find((page) => page.supportedFilters)?.supportedFilters;

  return {
    ...combined,
    ...(viewer?.viewerKey && { viewerKey: viewer.viewerKey, viewerLabel: viewer.viewerLabel ?? viewer.viewerKey }),
    ...(supportedFilters && { supportedFilters }),
  };
}

function nativeAccount(entry: IssueSource) {
  return {
    id: entry.source.accountId,
    login: entry.login,
    repositories: entry.repositories.slice(0, MAX_REPOSITORIES),
  };
}

function nativePage(entry: IssueSource, page: IssuePage): IssuePage {
  return {
    ...combineIssuePages([page, ...repositoryLimit(entry.repositories.length)]),
    supportedFilters: nativeFilters,
    ...(entry.login && { viewerKey: entry.login.toLowerCase(), viewerLabel: entry.login }),
  };
}

export type SavedIssueSource = Awaited<ReturnType<typeof savedIssueSource>>;

export async function savedIssueSource(
  github: GitHubAccounts,
  fences: SavedIssueFences,
  read: Pick<IssueSourceRead, "entry" | "filters" | "signal" | "check">,
  previous?: { fence: RepositoryFence; pages: IssuePage[]; verifiedAt: number },
) {
  const { entry, filters, check, signal } = read;

  if (entry.source.kind !== "native") return;
  const account = nativeAccount(entry);
  const fence = new RepositoryFence(github.prs.client.memory, github.owner, account.id, account.repositories);
  let held = false;

  try {
    // A refresh writes one SQLite page at a time. Keep the last complete view until the new chain settles.
    if (previous && previous.fence.current() && github.http.now() - previous.verifiedAt <= MODULE_PAGE_MAX_AGE_MS) {
      fences.hold(fence);
      held = true;
      const { verifiedAt, pages } = previous;

      return {
        pages,
        fence,
        incomplete: false,
        meta: { stale: true, cachedAt: verifiedAt, verifiedAt, refreshing: true },
      };
    }

    const saved = await savedNativeIssues(github, account, entry.revision, filters, check, signal);

    if (!saved) return;

    fences.hold(fence);
    held = true;
    const { verifiedAt } = saved;
    const stale = github.http.now() - verifiedAt >= 30_000;

    return {
      fence,
      incomplete: saved.incomplete,
      pages: [nativePage(entry, saved.page)],
      meta: { stale, cachedAt: verifiedAt, verifiedAt, refreshing: stale || saved.incomplete },
    };
  } finally {
    if (!held) fence.release();
  }
}

/** Reads one authorized source. Provider calls share one live MCP session for this collection run. */
export async function readIssueSource(
  deps: { access: IssueAccess; github: GitHubAccounts },
  read: IssueSourceRead,
): Promise<IssuePage[]> {
  const { owner, entry, filters, allProjects, check, signal, force } = read;
  const { source } = entry;
  const id = source.accountId;
  const now = () => deps.github.http.now();
  await check();
  signal.throwIfAborted();

  if (source.kind === "native") {
    await waitForRead(deps.github.access.token(id), signal);
    await check();

    const page = await nativeIssuePages(
      deps.github,
      nativeAccount(entry),
      filters,
      check,
      signal,
      force,
      read.background,
    );

    return [nativePage(entry, page)];
  }

  const connection = await waitForRead(deps.access.connect(owner, id), signal);

  if (String(connection.row.revision) !== entry.revision || connection.row.connector_type !== source.provider)
    throw changedModuleList();

  return withIssueReader(
    connection,
    signal,
    check,
    (tool, outcome) => deps.access.audit(owner, id, tool, outcome),
    async (reader): Promise<IssuePage[]> => {
      switch (source.provider) {
        case "linear":
          return [
            combineSourcePages(
              await linearIssuePages(reader, filters, allProjects ? [""] : entry.selectedProjects, now),
            ),
          ];
        case "atlassian":
          return jiraIssuePages(reader, filters, now);
        case "github": {
          const names = entry.repositories.slice(0, MAX_REPOSITORIES).map((row) => row.name);
          const page = await githubMcpIssuePage(reader, filters, names, allProjects, now);

          return [combineSourcePages([page, ...repositoryLimit(entry.repositories.length)])];
        }

        default:
          return [{ items: [], state: "unsupported", diagnostics: [diagnostic("tool_unavailable")] }];
      }
    },
    true,
    { run: signal },
  );
}

/** A source that is not ready to read still reports a structured cause. */
export async function inactiveSourcePage(github: GitHubAccounts, entry: IssueSource) {
  const native = entry.source.kind === "native";

  if (entry.status === "partial" && native) {
    const row = await github.run((s) => s.owned(github.owner, entry.source.accountId)).catch(() => undefined);
    const refreshing = !!row && github.catalogue.refreshIfDue(row);

    return {
      page: {
        items: [],
        state: "partial",
        diagnostics: [diagnostic(refreshing ? "catalogue_refreshing" : "catalogue_unverified")],
      } satisfies IssuePage,
      refreshing,
    };
  }

  const state = entry.status === "partial" ? "partial" : "reconnect_required";

  return {
    page: {
      items: [],
      state,
      diagnostics: [diagnostic("reconnect_required", native ? { action: "connect_github" } : {})],
    } satisfies IssuePage,
    refreshing: false,
  };
}

export function sourceLimitPage(total: number, budget: number): IssuePage {
  return {
    items: [],
    state: "partial",
    diagnostics: [diagnostic("source_limit", { unit: "sources", affectedCount: budget, omittedCount: total - budget })],
  };
}

/**
 * Bounds provider work across sources and coalesces authorization checks. A permit is never held while
 * waiting for another one.
 */
export class IssueReadPermits {
  #free: number;
  readonly #queue: (() => void)[] = [];

  constructor(permits: number) {
    this.#free = permits;
  }

  async run<T>(signal: AbortSignal, use: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--;
    else {
      const { promise, resolve, reject } = Promise.withResolvers<void>();

      const abort = () => {
        const index = this.#queue.indexOf(resolve);

        if (index >= 0) this.#queue.splice(index, 1);
        reject(signal.reason);
      };

      signal.throwIfAborted();
      signal.addEventListener("abort", abort, { once: true });
      this.#queue.push(resolve);

      try {
        await promise;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    }

    try {
      return await use();
    } finally {
      const next = this.#queue.shift();

      if (next) next();
      else this.#free++;
    }
  }
}

/**
 * Joins concurrent checks without reusing a passed one. A caller only joins a check that starts after its call:
 * callers that arrive while one runs share the next check, so a revocation is never answered by an older pass.
 */
export function coalescedCheck(check: () => Promise<void>) {
  let running: Promise<void> | undefined;
  let queued: Promise<void> | undefined;

  const start = (): Promise<void> => {
    const flight = check().finally(() => {
      if (running === flight) running = undefined;
    });

    running = flight;

    return flight;
  };

  return async () => {
    if (!running) return start();

    queued ??= running
      .catch(() => undefined)
      .then(() => {
        queued = undefined;

        return start();
      });

    return queued;
  };
}
