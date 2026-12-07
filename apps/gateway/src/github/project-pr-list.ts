import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github, moduleLists } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Result, Schema } from "effect";
import { connectorProjectPrPage, type ProjectPrConnect } from "../connectors/project-pr-provider.ts";
import { changedModuleList, ModuleSnapshots } from "../module-lists/snapshot.ts";
import { compareModuleRows, readSourcePages } from "../module-lists/source-pages.ts";
import { waitForRead } from "./client.ts";
import { GitHubHttpFailure, githubFailure } from "./http.ts";
import {
  connectorProjectPrSourceId,
  nativeProjectPrSourceId,
  projectPrRevision,
  projectPrScope,
  projectPrSourceId,
  type RepositoryScope,
} from "./project-pr-access.ts";
import { nativeProjectPrPage, type ProjectPrPage } from "./project-pr-page.ts";
import { ProjectPrState } from "./project-pr-state.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { projectPrLinkKey } from "./store-pr-thread-links.ts";

const SOURCE_BUDGET = 24;
const ROW_LIMIT = 1_500;

interface Source {
  repository: string;
  sourceId: string;
  repositoryKey: string;
  label: string;
  kind: "native" | "mcp";
  workspaces: RepositoryScope["workspaces"];
  read: (signal: AbortSignal) => Promise<ProjectPrPage>;
}

function failurePage(cause: unknown): ProjectPrPage {
  const error = githubFailure(cause);

  const retryAt =
    cause instanceof GitHubHttpFailure && cause.retryAt ? timestampFromDate(new Date(cause.retryAt)) : undefined;

  const states: Partial<Record<Code, string>> = {
    [Code.ResourceExhausted]: "rate_limited",
    [Code.Unimplemented]: "unsupported",
    [Code.PermissionDenied]: "installation_required",
    [Code.Unauthenticated]: "account_required",
    [Code.FailedPrecondition]: "account_required",
  };

  const state = states[error.code] ?? "unavailable";

  return { items: [], state, ...(retryAt && { retryAt }) };
}

function rowsIn(page: ProjectPrPage, source: Source) {
  const workspaces = source.workspaces.map((row) =>
    create(moduleLists.ModuleWorkspaceSchema, {
      projectId: row.project_id,
      workspaceId: row.workspace_id,
      workerId: row.worker_id,
      projectLabel: row.project_label,
      workspaceLabel: row.workspace_label,
    }),
  );

  return page.items.map((row) =>
    create(github.ProjectPullRequestRowSchema, {
      ...row,
      updatedAt: timestampFromDate(row.updatedAt),
      repositoryName: source.repository,
      repositoryKey: source.repositoryKey,
      sourceId: source.sourceId,
      accessKind: source.kind,
      workspaces,
    }),
  );
}

class ProjectPrList {
  readonly #snapshots;

  constructor(
    readonly prs: GitHubPullRequests,
    readonly connect: ProjectPrConnect,
  ) {
    this.#snapshots = new ModuleSnapshots<github.ProjectPullRequestRow, github.ProjectPullRequestSource>(() =>
      prs.accounts.http.now(),
    );
  }

  async list(
    owner: string,
    audience: () => Promise<string>,
    request: github.ListProjectPullRequestsRequest,
    caller: AbortSignal,
  ) {
    const { run } = this.prs.accounts;
    const filter = Schema.decodeUnknownResult(ProjectPrState)(request.state || "open");
    const query = request.query.trim().toLowerCase();
    const limit = Math.min(request.limit || 30, 100);

    if (Result.isFailure(filter) || query.length > 256)
      throw new ConnectError("Choose a pull request state and a query of up to 256 characters.", Code.InvalidArgument);

    const state = filter.success;
    const authority = await audience();
    const binding = JSON.stringify([authority, request.projectId, state, query, limit]);
    const scope = () => run((store) => store.projectPrTransaction(projectPrScope(store, owner, request.projectId)));

    let repos = await scope().catch((cause) => {
      if (request.cursor && cause instanceof ConnectError && cause.code === Code.NotFound) throw changedModuleList();
      throw cause;
    });

    if (request.cursor) {
      const revision = projectPrRevision(repos);
      const page = this.#snapshots.resume(owner, binding, revision, request.cursor, limit);
      const response = await this.#withLinks(owner, page, caller);

      if (revision !== projectPrRevision(await scope()) || authority !== (await audience())) throw changedModuleList();
      caller.throwIfAborted();

      return response;
    }

    const signal = AbortSignal.any([caller, AbortSignal.timeout(8_000)]);
    const accounts = repos.size ? await run((s) => s.connectedGitHubAccounts(owner)) : [];
    // The existing catalogue binds App installations and accounts. PAT mappings must already be selected.
    const app = accounts.some((row) => row.auth_kind === "device");
    const refreshing = app && (await waitForCatalogue(this.prs, repos, signal));

    if (app) repos = await scope();

    const options = { owner, state, hasAccount: accounts.length > 0, refreshing };
    let revision = projectPrRevision(repos);
    let pages = await this.#readPages(repos, options, signal);
    const current = await scope();
    const currentRevision = projectPrRevision(current);

    if (authority !== (await audience())) throw changedModuleList();

    if (revision !== currentRevision) {
      // The first upstream read can rotate a native token. Only retry if all source and workspace bindings survived.
      if (projectPrRevision(repos, false) !== projectPrRevision(current, false)) throw changedModuleList();
      caller.throwIfAborted();
      revision = currentRevision;
      pages = await this.#readPages(current, options, signal);
    }

    const statuses = pages.map(({ source, page }) =>
      create(github.ProjectPullRequestSourceSchema, {
        repositoryName: source.repository,
        accessKind: source.kind,
        status: create(moduleLists.ModuleSourceStateSchema, {
          sourceId: source.sourceId,
          label: source.label,
          ...page,
        }),
      }),
    );

    const items = mergeRows(pages, query);
    const page = this.#snapshots.start(owner, binding, revision, items, statuses, limit);

    const response = await this.#withLinks(owner, page, caller);

    if (revision !== projectPrRevision(await scope()) || authority !== (await audience())) throw changedModuleList();
    caller.throwIfAborted();

    return response;
  }

  #readPages(
    repos: ReadonlyMap<string, RepositoryScope>,
    options: { owner: string; state: ProjectPrState; hasAccount: boolean; refreshing: boolean },
    signal: AbortSignal,
  ) {
    const sources = [...repos].flatMap(([name, repo]) => this.#sources(name, repo, options));

    return readSourcePages(
      sources.map((source, index) => ({ source, index })),
      async ({ source, index }) => {
        const page =
          index >= SOURCE_BUDGET
            ? {
                items: [],
                state: "partial",
                detail: "The source limit was reached. Select a project to see more sources.",
              }
            : await source.read(signal).catch(failurePage);

        return { source, page };
      },
    );
  }

  #sources(
    name: string,
    repo: RepositoryScope,
    {
      owner,
      state,
      hasAccount,
      refreshing,
    }: { owner: string; state: ProjectPrState; hasAccount: boolean; refreshing: boolean },
  ): Source[] {
    const { native } = repo;

    const missingAccess = hasAccount ? "installation_required" : "account_required";

    const first: Source = {
      repository: name,
      sourceId: native ? nativeProjectPrSourceId(owner, native) : projectPrSourceId(owner, name, "native", []),
      repositoryKey: native?.repository_id ?? name,
      label: name,
      kind: "native",
      workspaces: repo.workspaces,
      read: (signal) =>
        native
          ? nativeProjectPrPage(this.prs, native, state, signal)
          : Promise.resolve({
              items: [],
              state: refreshing ? "refreshing" : missingAccess,
            }),
    };

    return [
      first,
      ...[...Map.groupBy(repo.connectors, (row) => row.id)].map(([id, grants]): Source => {
        const account = grants[0]!;
        const projects = new Set(grants.map((grant) => grant.project_id));

        return {
          repository: name,
          repositoryKey: name,
          sourceId: connectorProjectPrSourceId(owner, name, account),
          label: account.label,
          kind: "mcp",
          workspaces: repo.workspaces.filter((row) => projects.has(row.project_id)),
          read: (signal) =>
            connectorProjectPrPage(
              this.connect,
              { owner, id, revision: account.revision, repository: name },
              state,
              () => this.prs.accounts.http.now(),
              signal,
            ),
        };
      }),
    ];
  }

  async #withLinks(
    owner: string,
    page: Omit<github.ListProjectPullRequestsResponse, "$typeName">,
    signal: AbortSignal,
  ) {
    const keys = page.items.map((row) => projectPrLinkKey(row.repositoryName, row.number));

    const links = keys.length
      ? await this.prs.accounts.run((s) => s.projectPrThreadLinks(owner, keys))
      : new Map<string, never[]>();

    signal.throwIfAborted();

    return clone(
      github.ListProjectPullRequestsResponseSchema,
      create(github.ListProjectPullRequestsResponseSchema, {
        ...page,
        items: page.items.map((row) => {
          const matches = links.get(projectPrLinkKey(row.repositoryName, row.number)) ?? [];

          const linked =
            row.accessKind === "native" ? matches.filter((link) => link.repository_id === row.repositoryKey) : matches;

          const identity = linked[0]?.repository_id;
          const active = linked.filter((link) => link.repository_id === identity);

          return {
            ...row,
            linkedThreadIds: active.map((link) => link.thread_id),
            linkedThreadCount: active[0]?.total ?? 0,
          };
        }),
      }),
    );
  }
}

async function waitForCatalogue(
  prs: GitHubPullRequests,
  repos: ReadonlyMap<string, RepositoryScope>,
  signal: AbortSignal,
) {
  try {
    await waitForRead(prs.repositories.refresh(), signal);
    const missing = [...repos].filter(([, repo]) => !repo.native).slice(0, SOURCE_BUDGET);
    await readSourcePages(missing, ([name]) =>
      signal.aborted ? Promise.resolve(undefined) : prs.repositories.cached(name).catch(() => undefined),
    );
  } catch {
    // A timed-out caller leaves the shared catalogue refresh running.
    return signal.aborted;
  }

  return false;
}

function mergeRows(pages: { source: Source; page: ProjectPrPage }[], query: string) {
  const rows = new Map<string, github.ProjectPullRequestRow>();

  for (const { source, page } of pages)
    for (const row of rowsIn(page, source)) {
      const key = projectPrLinkKey(row.repositoryName, row.number);

      if (!rows.has(key)) rows.set(key, row);
    }

  return [...rows.values()]
    .filter(
      (row) => !query || `${row.repositoryName}#${row.number} ${row.title} ${row.author}`.toLowerCase().includes(query),
    )
    .sort((a, b) =>
      compareModuleRows(
        a.updatedAt,
        b.updatedAt,
        projectPrLinkKey(a.repositoryName, a.number),
        projectPrLinkKey(b.repositoryName, b.number),
      ),
    )
    .slice(0, ROW_LIMIT);
}

const lists = new WeakMap<GitHubPullRequests, ProjectPrList>();

export function projectPrList(prs: GitHubPullRequests, connect: ProjectPrConnect) {
  const existing = lists.get(prs);

  if (existing) return existing;
  const list = new ProjectPrList(prs, connect);
  lists.set(prs, list);

  return list;
}
