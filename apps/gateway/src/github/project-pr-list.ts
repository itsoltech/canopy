import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import { clone, create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ProjectPrConnect } from "../connectors/project-pr-provider.ts";
import { diagnostic } from "../module-lists/diagnostics.ts";
import { changedModuleList, ModuleSnapshots } from "../module-lists/snapshot.ts";
import {
  connectorProjectPrSourceId,
  nativeProjectPrSourceId,
  prepareProjectPrScope,
  ProjectPrFences,
  projectPrReadScope,
  projectPrRevision,
  projectPrSourceId,
  type RepositoryScope,
} from "./project-pr-access.ts";
import { projectPrFilters, mergeRows, sourceStatus } from "./project-pr-filters.ts";
import { projectPrFailure } from "./project-pr-page.ts";
import { ProjectPrSources, projectPrSourceLimit, type ProjectPrSource } from "./project-pr-sources.ts";
import { prBrowseState } from "./project-pr-state.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { projectPrLinkKey, projectPrLinkedRepoKey, type ThreadLink } from "./store-pr-thread-links.ts";

const contractVersion = 2;
const maxRememberedViews = 64;

type SourcePage = Awaited<ReturnType<ProjectPrSources["read"]>>[number];

type Scope = () => Promise<Map<string, RepositoryScope>>;

type Audience = () => Promise<string>;

type Filters = ReturnType<typeof projectPrFilters>;

type Linked = Awaited<ReturnType<ProjectPullRequestList["activeLinks"]>>;

type Snapshot = Omit<
  github.ListProjectPullRequestsResponse,
  "$typeName" | "listContractVersion" | "availableRepositories"
>;

interface ListScope {
  owner: string;
  scope: Scope;
  audience: Audience;
  authority: string;
  request: github.ListProjectPullRequestsRequest;
  filters: Filters;
  key: string;
  binding: string;
}

const pick = (repos: Map<string, RepositoryScope>, name: string) =>
  name ? [...repos].filter(([repository]) => repository === name) : [...repos];

function authorized(repos: Map<string, RepositoryScope>) {
  return [...repos].flatMap(([name, repo]) =>
    repo.native || repo.catalogueAuthorized || repo.connectors.length > 0 ? [name] : [],
  );
}

function activeRowLinks(row: github.ProjectPullRequestRow, links: ReadonlyMap<string, ThreadLink[]>) {
  // The MCP search currently supplies no immutable repository ID to prove that these local links refer to its row.
  if (row.accessKind !== "native") return [];
  const matches = links.get(projectPrLinkKey(row.repositoryName, row.number));

  return matches?.filter((link) => link.repository_id === row.repositoryKey) ?? [];
}

export class ProjectPullRequestList {
  readonly #snapshots;
  readonly #fences;
  readonly #sources;
  readonly #views = new Map<string, { fingerprint: string; cursor: string }>();

  constructor(
    readonly prs: GitHubPullRequests,
    connect: ProjectPrConnect,
    foregroundBudgetMs?: number,
  ) {
    this.#snapshots = new ModuleSnapshots<github.ProjectPullRequestRow, github.ProjectPullRequestSource>(() =>
      prs.accounts.http.now(),
    );
    this.#fences = new ProjectPrFences(prs);
    this.#sources = new ProjectPrSources(prs, connect, foregroundBudgetMs);
  }

  async stop() {
    await this.#sources.stop();
    this.#fences.dispose();
  }

  async #input(owner: string, audience: Audience, request: github.ListProjectPullRequestsRequest) {
    const filters = projectPrFilters(request);
    const limit = Math.min(request.limit || 30, 100);
    const authority = await audience();
    const key = JSON.stringify([authority, request.projectId]);
    const binding = JSON.stringify([key, filters, limit]);

    const scope = () =>
      projectPrReadScope(this.prs, owner, request.projectId).catch((cause) => {
        if (request.cursor && cause instanceof ConnectError && cause.code === Code.NotFound) throw changedModuleList();
        throw cause;
      });

    return { owner, scope, audience, authority, request, filters, key, binding, limit };
  }

  // Read the same authorized generation before UI pagination. Creation time and branch
  // are gateway-only metadata, and the runner does not need thread links.
  async automationSnapshot(projectId: string, caller: AbortSignal) {
    const request = create(github.ListProjectPullRequestsRequestSchema, { projectId, state: "all", refresh: true });
    const input = await this.#input(this.prs.accounts.owner, async () => "automations", request);
    caller.throwIfAborted();
    const { items, statuses, pages } = await this.#read(input, caller, true);

    const bySource = new Map(
      pages.map(({ source, page }) => [source.sourceId, new Map(page.items.map((row) => [row.number, row]))]),
    );

    return {
      sources: statuses,
      items: items.map((row) => {
        const original = bySource.get(row.sourceId)?.get(row.number);

        return { ...row, createdAt: original?.createdAt, branch: original?.branch ?? "" };
      }),
    };
  }

  async list(owner: string, audience: Audience, request: github.ListProjectPullRequestsRequest, caller: AbortSignal) {
    const input = await this.#input(owner, audience, request);
    const { scope, binding, limit } = input;
    caller.throwIfAborted();

    if (request.cursor) {
      const repos = await scope();
      const linked = await this.activeLinks(input, repos);
      const revision = this.#revision(input, repos, linked);
      const page = this.#snapshots.resume(owner, binding, revision, request.cursor, limit);

      return this.#publish(input, page, repos, revision, caller);
    }

    const { items, statuses, revision, current } = await this.#read(input, caller, true);
    const page = this.#snapshot(owner, binding, revision, items, statuses, limit);

    return this.#publish(input, page, current, revision, caller);
  }

  async #read(
    input: ListScope,
    caller: AbortSignal,
    retry: boolean,
  ): Promise<{
    items: github.ProjectPullRequestRow[];
    statuses: github.ProjectPullRequestSource[];
    pages: SourcePage[];
    revision: string;
    current: Map<string, RepositoryScope>;
  }> {
    const { owner, scope, filters, request } = input;

    const { repos, diagnostics } = await prepareProjectPrScope(
      this.prs,
      scope,
      filters.repository,
      projectPrSourceLimit,
    );

    const linked = await this.activeLinks(input, repos);
    const sources = this.#inventory(input, repos, diagnostics);

    const results = await this.#sources.read(
      sources,
      {
        owner,
        scope: input.key,
        state: filters.state,
        refresh: request.refresh,
        refreshSourceIds: request.refreshSourceIds,
        ...(linked && { links: linked.numbers }),
      },
      caller,
    );

    const current = await scope();

    if (input.authority !== (await input.audience())) throw changedModuleList();

    if (projectPrRevision(repos) !== projectPrRevision(current)) {
      if (retry && projectPrRevision(repos, false) === projectPrRevision(current, false))
        return this.#read(input, caller, false);
      throw changedModuleList();
    }

    const pages = results.map((entry) => this.#authorizedPage(entry));
    const { items, clipped } = mergeRows(pages, filters);
    const cappedSource = linked?.capped && pages.find(({ source }) => source.access.kind === "native")?.source.sourceId;

    const statuses = pages.map((entry) =>
      sourceStatus(entry, filters, clipped, cappedSource === entry.source.sourceId),
    );

    const revision = this.#revision(input, current, linked);
    caller.throwIfAborted();

    return { items, statuses, pages, revision, current };
  }

  #snapshot(
    owner: string,
    binding: string,
    revision: string,
    items: github.ProjectPullRequestRow[],
    statuses: github.ProjectPullRequestSource[],
    limit: number,
  ) {
    const key = JSON.stringify([owner, binding]);

    const fingerprint = createHash("sha256")
      .update(serialize([revision, items, statuses]))
      .digest("base64url");

    const previous = this.#views.get(key);
    this.#views.delete(key);

    if (previous?.fingerprint === fingerprint) {
      try {
        const page = this.#snapshots.resume(owner, binding, revision, previous.cursor, limit);
        this.#views.set(key, previous);

        return page;
      } catch (cause) {
        if (!(cause instanceof ConnectError && cause.code === Code.FailedPrecondition)) throw cause;
      }
    }

    const page = this.#snapshots.start(owner, binding, revision, items, statuses, limit);
    this.#views.set(key, { fingerprint, cursor: page.snapshot });

    if (this.#views.size > maxRememberedViews) {
      const oldest = this.#views.keys().next().value;

      if (oldest !== undefined) this.#views.delete(oldest);
    }

    return page;
  }

  // This inventory snapshot follows immutable GitHub repository IDs and active owner-owned thread links.
  async activeLinks(input: ListScope, repos: Map<string, RepositoryScope>) {
    if (!input.filters.linkedOnly) return;

    const keys = pick(repos, input.filters.repository)
      .flatMap(([name, repo]) => (repo.native ? [projectPrLinkedRepoKey(name, repo.native.repository_id)] : []))
      .slice(0, projectPrSourceLimit);

    return this.prs.accounts.run((store) => store.projectPrActiveLinks(input.owner, keys));
  }

  #revision(input: ListScope, repos: Map<string, RepositoryScope>, linked: Linked) {
    const fences = pick(repos, input.filters.repository).map(([name, repo]) => [
      repo.native && this.#fences.capture(input.owner, repo.native).id,
      ...repo.connectors.map((grant) =>
        this.#sources.connectorEpochs.current(connectorProjectPrSourceId(input.owner, name, grant)),
      ),
    ]);

    return JSON.stringify([projectPrRevision(repos), linked?.fingerprint, fences]);
  }

  #authorizedPage(entry: SourcePage): SourcePage {
    const { source, page } = entry;

    const access = source.access;

    if (
      access.kind === "unavailable" ||
      (access.kind === "native"
        ? access.fence.scope.current()
        : access.epoch === this.#sources.connectorEpochs.current(source.sourceId))
    )
      return entry;

    if (!page.items.length && !page.verifiedAt && page.diagnostics?.length) return entry;

    return { source, page: projectPrFailure(undefined, source.repository, "permission_denied") };
  }

  #inventory(
    input: ListScope,
    repos: Map<string, RepositoryScope>,
    diagnostics: Awaited<ReturnType<typeof prepareProjectPrScope>>["diagnostics"],
  ): ProjectPrSource[] {
    const { owner, filters, key } = input;
    const live = liveScope(input);

    return pick(repos, filters.repository).flatMap(([name, repo]) => {
      const native = repo.native;
      const issue = diagnostics.get(name) ?? diagnostic("catalogue_unverified", { subject: name });
      const first: ProjectPrSource[] = [];
      const base = { repository: name, workspaces: repo.workspaces };

      const assertSame = async () => {
        const current = (await live()).get(name);

        if (!current || projectPrRevision(new Map([[name, repo]])) !== projectPrRevision(new Map([[name, current]])))
          throw changedModuleList();
      };

      if (native) {
        const fence = this.#fences.capture(owner, native);

        const authorize = async () => {
          await assertSame();
          fence.scope.check();
        };

        first.push({
          ...base,
          sourceId: nativeProjectPrSourceId(owner, native),
          label: name,
          repositoryKey: native.repository_id,
          generation: JSON.stringify([native.account_revision, fence.id, repo.workspaces]),
          authorize,
          access: {
            kind: "native",
            fence,
            read: {
              owner,
              scope: key,
              access: native,
              state: prBrowseState(filters.state),
              force: false,
              authorize,
            },
          },
        });
      } else {
        first.push({
          ...base,
          sourceId: projectPrSourceId(owner, name, "native", []),
          label: name,
          repositoryKey: name,
          generation: "",
          authorize: assertSame,
          access: { kind: "unavailable", diagnostic: issue },
        });
      }

      for (const [id, grants] of Map.groupBy(repo.connectors, (row) => row.id)) {
        const account = grants[0];

        if (!account) continue;
        const projects = new Set(grants.map((grant) => grant.project_id));
        const workspaces = repo.workspaces.filter((row) => projects.has(row.project_id));

        const sourceId = connectorProjectPrSourceId(owner, name, account);
        const epoch = this.#sources.connectorEpochs.current(sourceId);

        first.push({
          ...base,
          workspaces,
          sourceId,
          label: account.label,
          repositoryKey: name,
          generation: JSON.stringify([account.revision, workspaces, epoch]),
          authorize: assertSame,
          access: { kind: "mcp", id, revision: account.revision, epoch },
        });
      }

      return first;
    });
  }

  async #publish(
    input: ListScope,
    page: Snapshot,
    repos: Map<string, RepositoryScope>,
    revision: string,
    caller: AbortSignal,
  ) {
    const keys = page.items
      .filter((row) => row.accessKind === "native")
      .map((row) => projectPrLinkKey(row.repositoryName, row.number));

    const links = keys.length
      ? await this.prs.accounts.run((s) => s.projectPrThreadLinks(input.owner, keys))
      : new Map<string, ThreadLink[]>();

    const current = await input.scope();
    const linked = await this.activeLinks(input, current);

    if (input.authority !== (await input.audience()) || revision !== this.#revision(input, current, linked))
      throw changedModuleList();
    caller.throwIfAborted();

    return clone(
      github.ListProjectPullRequestsResponseSchema,
      create(github.ListProjectPullRequestsResponseSchema, {
        ...page,
        listContractVersion: contractVersion,
        availableRepositories: authorized(repos),
        items: page.items.flatMap((row) => {
          const active = activeRowLinks(row, links);

          return input.filters.linkedOnly && !active.length
            ? []
            : [
                {
                  ...row,
                  linkedThreadIds: active.map((link) => link.thread_id),
                  linkedThreadCount: active[0]?.total ?? 0,
                },
              ];
        }),
      }),
    );
  }
}

function liveScope(input: ListScope) {
  let inFlight: ReturnType<Scope> | undefined;

  return () => {
    inFlight ??= Promise.all([input.scope(), input.audience()])
      .then(([repos, authority]) => {
        if (authority !== input.authority) throw changedModuleList();

        return repos;
      })
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  };
}

const lists = new WeakMap<GitHubPullRequests, ProjectPullRequestList>();

export function projectPrList(prs: GitHubPullRequests, connect: ProjectPrConnect) {
  const existing = lists.get(prs);

  if (existing) return existing;
  const list = new ProjectPullRequestList(prs, connect);
  lists.set(prs, list);

  return list;
}

export async function stopProjectPrList(prs: GitHubPullRequests) {
  await lists.get(prs)?.stop();
}
