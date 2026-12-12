import { createHash } from "node:crypto";
import { clone, create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { detachDatabaseScope } from "../database-runner.ts";
import type { GitHubAccounts } from "../github/accounts.ts";
import { diagnostic } from "../module-lists/diagnostics.ts";
import { ModuleListRefresh, ModuleRefreshCapacityError, type ModuleRefreshOptions } from "../module-lists/refresh.ts";
import { changedModuleList, ModuleSnapshots } from "../module-lists/snapshot.ts";
import {
  SourceCollectionCache,
  sourceCollectionKey,
  type SourceCollectionCacheOptions,
  type SourceCollectionKey,
} from "../module-lists/source-collections.ts";
import {
  afterIssueFailure,
  cacheable,
  IssueBackoff,
  denied,
  hasData,
  partialRetryAt,
  retainable,
  transient,
  transientFailure,
  type IssueCoverage,
} from "./issue-list-cache.ts";
import { CollectionFences, RepositoryFence, SavedIssueFences, withoutRepositories } from "./issue-list-fences.ts";
import { issueFilterBinding, issueListFilters, type IssueListFilters } from "./issue-list-filters.ts";
import {
  issueStatuses,
  mergeIssues,
  noSourceMeta,
  rowLimitOmissions,
  type IssueSourceMeta,
  type ReadIssuePage,
} from "./issue-list-merge.ts";
import {
  coalescedCheck,
  inactiveSourcePage,
  IssueReadPermits,
  hasSourceRotations,
  sourceFingerprint,
  narrowIssueSource,
  readIssueSource,
  savedIssueSource,
  type SavedIssueSource,
  sourceLimitPage,
} from "./issue-list-sources.ts";
import { revalidateIssuePage, type IssueAccess } from "./issue-list-validation.ts";
import { failurePage, type IssuePage } from "./issue-providers/list-common.ts";
import {
  availableIssueRepositories,
  issueScopeRevision,
  type IssueScope,
  type IssueSource,
} from "./owner-issue-sources.ts";

const SOURCE_BUDGET = 24;
const ROW_LIMIT = 1500;
const HOME_BUDGET_MS = 8_000;
const LIST_CONTRACT_VERSION = 2;

export interface OwnerIssueListOptions {
  /** Foreground wait for sources without usable data. Pending sources are reported as refreshing. */
  readonly foregroundMs?: number;
  /** Provider time for one source read; earlier pages are kept when it passes. */
  readonly collectionMs?: number;
  readonly refresh?: ModuleRefreshOptions;
  readonly cache?: Omit<SourceCollectionCacheOptions, "now">;
}

interface ListContext {
  owner: string;
  project: string;
  selectedId: string;
  authority: string;
  filters: IssueListFilters;
  allProjects: boolean;
  saved: SavedIssueFences;
}

interface SourceResult {
  pages: IssuePage[];
  verifiedAt?: number | undefined;
}

export class OwnerIssueList {
  readonly #snapshots;
  readonly #backoff = new IssueBackoff();
  readonly #cache: SourceCollectionCache<IssuePage, IssueCoverage>;
  readonly #fences = new CollectionFences();
  readonly #previous = new Map<string, { fence: RepositoryFence; pages: IssuePage[]; verifiedAt: number }>();
  readonly #refresh: ModuleListRefresh<SourceResult>;
  readonly #permits = new IssueReadPermits(4);
  readonly #foregroundMs: number;
  readonly #collectionMs: number;

  constructor(
    readonly access: IssueAccess,
    readonly github: GitHubAccounts,
    options: OwnerIssueListOptions = {},
  ) {
    const now = () => github.http.now();
    this.#snapshots = new ModuleSnapshots<connectors.IssueListItem, connectors.IssueSourceStatus>(now);
    this.#cache = new SourceCollectionCache({ ...options.cache, now });
    this.#refresh = new ModuleListRefresh(options.refresh);
    this.#foregroundMs = options.foregroundMs ?? 1_000;
    this.#collectionMs = options.collectionMs ?? 20_000;
  }

  dispose() {
    this.#fences.dispose();

    return this.#refresh.dispose();
  }

  async list(
    owner: string,
    audience: () => Promise<string>,
    request: connectors.ListIssuesRequest,
    caller: AbortSignal,
  ) {
    const filters = issueListFilters(request);
    const { projectId, sourceId, cursor } = request;
    const limit = Math.min(request.limit || 30, 100);
    const authority = await audience();
    const binding = JSON.stringify([authority, projectId, sourceId, issueFilterBinding(filters), limit]);
    const project = projectId.toLowerCase();
    const selectedId = sourceId.toLowerCase();

    const scope = async () =>
      this.access.scope(owner, project, selectedId).catch((cause) => {
        if (cursor && cause instanceof ConnectError && cause.code === Code.NotFound) throw changedModuleList();
        throw cause;
      });

    let selected = await scope();
    let revision = issueScopeRevision(selected);

    const check = async () => {
      caller.throwIfAborted();

      if (authority !== (await audience()) || revision !== issueScopeRevision(await scope())) throw changedModuleList();
    };

    if (cursor) {
      const page = this.#snapshots.resume(owner, binding, revision, cursor, limit);
      const signal = AbortSignal.any([caller, AbortSignal.timeout(HOME_BUDGET_MS)]);
      await revalidateIssuePage(this.github, this.access, owner, selected, page, check, signal);
      await check();

      return this.#response(page, selected);
    }

    using saved = new SavedIssueFences();
    const context = { saved, owner, project, selectedId, authority, filters, allProjects: !projectId };
    let pages = await this.#collect(context, selected, caller);
    const current = await scope();
    const currentRevision = issueScopeRevision(current);

    if (authority !== (await audience())) throw changedModuleList();

    if (revision !== currentRevision) {
      if (!hasSourceRotations(selected, current, this.github)) throw changedModuleList();
      caller.throwIfAborted();
      selected = current;
      revision = currentRevision;
      pages = await this.#collect(context, selected, caller);
    }

    const matching = pages.map((entry) => ({
      ...entry,
      page: {
        ...entry.page,
        items: entry.page.items.filter((row) => filters.state === "all" || row.state === filters.state),
      },
    }));

    const rows = mergeIssues(matching, selected.workspaces, new Map(selected.repositoryIds));
    const statuses = issueStatuses(pages, rowLimitOmissions(rows.slice(ROW_LIMIT)));
    await check();
    saved.check();
    const page = this.#snapshots.start(owner, binding, revision, rows.slice(0, ROW_LIMIT), statuses, limit);

    return this.#response(page, selected);
  }

  #response(
    page: ReturnType<ModuleSnapshots<connectors.IssueListItem, connectors.IssueSourceStatus>["start"]>,
    scope: IssueScope,
  ) {
    return clone(
      connectors.ListIssuesResponseSchema,
      create(connectors.ListIssuesResponseSchema, {
        ...page,
        listContractVersion: LIST_CONTRACT_VERSION,
        availableRepositories: availableIssueRepositories(scope),
      }),
    );
  }

  async #collect(context: ListContext, scope: IssueScope, caller: AbortSignal): Promise<ReadIssuePage[]> {
    const eligible = scope.sources.flatMap((entry) => narrowIssueSource(entry, context.filters) ?? []);
    const until = performance.now() + this.#foregroundMs;
    const active = eligible.filter((entry) => entry.status === "connected");

    const read = await Promise.all(
      eligible.map(async (entry): Promise<ReadIssuePage[]> => {
        if (entry.status !== "connected") {
          const { page, refreshing } = await inactiveSourcePage(this.github, entry);

          return [{ source: entry, page, meta: { ...noSourceMeta, refreshing } }];
        }

        if (active.indexOf(entry) >= SOURCE_BUDGET)
          return [{ source: entry, page: sourceLimitPage(active.length, SOURCE_BUDGET), meta: noSourceMeta }];

        const { pages, meta } = await this.#source(context, entry, caller, until);

        return pages.map((page) => ({ source: entry, page, meta }));
      }),
    );

    return read.flat();
  }

  #key(context: ListContext, entry: IssueSource): SourceCollectionKey {
    const { filters } = context;

    const shape = [
      "issues:v2",
      context.authority,
      sourceFingerprint(entry),
      context.allProjects,
      [filters.state, filters.assignee, filters.author, filters.query],
    ];

    return {
      owner: context.owner,
      account: entry.source.accountId,
      scopeKey: createHash("sha256").update(JSON.stringify(shape)).digest("base64url"),
    };
  }

  /** A cached collection while its source keeps access; a native one also needs each repository's access unchanged. */
  #cached(key: SourceCollectionKey, entry: IssueSource) {
    const cached = this.#cache.get(key, entry.revision);
    const id = sourceCollectionKey(key);

    if (!cached || entry.source.kind !== "native" || this.#fences.current(id)) return cached;
    // Only the collections that read the denied repository are evicted.
    this.#cache.invalidateScope(key.owner, key.account, key.scopeKey);
    this.#fences.drop(id);

    return undefined;
  }

  async #source(context: ListContext, entry: IssueSource, caller: AbortSignal, until: number) {
    const key = this.#key(context, entry);
    const flightKey = `${sourceCollectionKey(key)}:${entry.revision}`;
    const { refresh, refreshSourceIds } = context.filters;
    // A selective retry reads only the sources it names, also when the request asks for a refresh.
    const forced = refreshSourceIds.size ? refreshSourceIds.has(entry.source.sourceId) : refresh;
    const now = () => this.github.http.now();
    let cached = this.#cached(key, entry);

    const fromCache = (refreshing: boolean, notes: IssuePage["diagnostics"] = []) => {
      const pages = cached!.rows.map((page, index) =>
        index === 0 && notes.length ? { ...page, diagnostics: [...(page.diagnostics ?? []), ...notes] } : page,
      );

      const { verifiedAt, cachedAt, stale } = cached!;

      return { pages, meta: { verifiedAt, cachedAt, stale: stale || notes.length > 0, refreshing } };
    };

    // A kept partial read is shown with its causes until its bounded retry time.
    const due = (cached?.coverage.retryAt ?? Number.POSITIVE_INFINITY) <= now();

    if (cached && !cached.stale && !due && !forced) return fromCache(this.#refresh.isRefreshing(flightKey));

    const restore = () =>
      savedIssueSource(
        this.github,
        context.saved,
        {
          entry,
          filters: context.filters,
          signal: caller,
          check: () => this.#current(context, entry),
        },
        this.#previous.get(flightKey),
      );

    const saved = !cached && !forced ? await restore() : undefined;
    const running = this.#refresh.isRefreshing(flightKey);
    const failed = !forced && !running && this.#backoff.get(flightKey, now());

    if (failed) {
      const notes = failed.flatMap((page) => page.diagnostics ?? []);

      if (cached) return fromCache(false, cached.coverage.retryAt ? [] : notes);

      return afterIssueFailure(failed, saved);
    }

    if (saved && !saved.meta.refreshing) return { ...saved, meta: { ...saved.meta, refreshing: running } };

    let flight: Promise<SourceResult>;

    try {
      flight = detachDatabaseScope(() =>
        this.#refresh.start(flightKey, async (signal) => {
          const result = await this.#load(context, entry, key, signal, {
            force: forced,
            background: !forced && !!(cached || saved),
            flightKey,
            saved,
          });

          this.#backoff.record(flightKey, result.pages, now());

          return result;
        }),
      );
    } catch (cause) {
      if (!(cause instanceof ModuleRefreshCapacityError)) throw cause;
      const busy = diagnostic("capacity_busy");

      if (cached) return fromCache(false, [busy]);

      return afterIssueFailure([{ items: [], state: "unavailable", diagnostics: [busy] }], saved);
    }

    // Stale data is served at once while one refresh runs for every reader.
    if (cached && !forced) return fromCache(true);

    if (saved) return saved;

    const budget = Math.max(0, Math.round(until - performance.now()));
    let outcome;

    try {
      outcome = await this.#refresh.wait(flight, { signal: caller, foregroundBudgetMs: budget });
    } catch (cause) {
      caller.throwIfAborted();

      if (cause instanceof ConnectError) throw cause;

      return { pages: [failurePage(cause instanceof Error ? cause : undefined, now())], meta: noSourceMeta };
    }

    // Access may have changed while the read ran; a denied repository's collection is never served.
    cached = this.#cached(key, entry);

    if (outcome.status === "refreshing") {
      if (cached) return fromCache(true);
      const progress = await restore();

      if (progress) return { ...progress, meta: { ...progress.meta, refreshing: true } };

      return {
        pages: [{ items: [], state: "partial", diagnostics: [] }],
        meta: { ...noSourceMeta, refreshing: true },
      };
    }

    const { pages, verifiedAt } = outcome.value;

    // A complete earlier read wins over a new partial one; a kept partial one gives way to newer rows.
    if (cached && transientFailure(pages) && (cached.coverage.retryAt === undefined || !retainable(pages)))
      return fromCache(
        false,
        pages.flatMap((page) => page.diagnostics ?? []).filter((note) => transient.has(note.reason)),
      );

    const meta: IssueSourceMeta = { verifiedAt, cachedAt: verifiedAt, stale: false, refreshing: false };

    return { pages, meta };
  }

  /** Runs under the refresh's own lifetime; access is re-read from the owner's inventory, not the caller. */
  async #load(
    context: ListContext,
    entry: IssueSource,
    key: SourceCollectionKey,
    flight: AbortSignal,
    {
      force,
      background,
      flightKey,
      saved,
    }: { force: boolean; background: boolean; flightKey: string; saved: SavedIssueSource },
  ) {
    const signal = AbortSignal.any([flight, AbortSignal.timeout(this.#collectionMs)]);
    const current = coalescedCheck(() => this.#current(context, entry));

    const check = async () => {
      flight.throwIfAborted();
      await current();
    };

    const read = { ...context, entry, check, signal, force, background };
    const now = () => this.github.http.now();
    const native = entry.source.kind === "native";
    const repositories = native ? entry.repositories : [];
    const memory = this.github.prs.client.memory;

    const fence = new RepositoryFence(memory, context.owner, entry.source.accountId, repositories);

    if (saved && !saved.incomplete && saved.fence.current())
      this.#previous.set(flightKey, { fence, pages: saved.pages, verifiedAt: saved.meta.verifiedAt });

    try {
      return await this.#permits.run(flight, async (): Promise<SourceResult> => {
        const found = await readIssueSource(this, read).catch((cause) => [
          failurePage(cause instanceof Error ? cause : undefined, now()),
        ]);

        flight.throwIfAborted();
        await this.#current(context, entry);
        // Rows of a repository whose access changed during the read are never returned or stored.
        const stale = fence.stale();
        const pages = withoutRepositories(found, stale);
        const at = now();
        const kept = this.#store(key, entry, pages, at, !stale.length);

        if (kept && native)
          for (const lost of this.#fences.hold(sourceCollectionKey(key), key, fence)) this.#evict(lost);

        if (!kept) fence.release();

        return { pages, verifiedAt: pages.some(hasData) ? at : undefined };
      });
    } catch (cause) {
      fence.release();
      throw cause;
    } finally {
      if (this.#previous.get(flightKey)?.fence === fence) this.#previous.delete(flightKey);
    }
  }

  /** Stores reusable data and evicts what lost access; returns whether the collection was stored. */
  #store(key: SourceCollectionKey, entry: IssueSource, pages: IssuePage[], at: number, fenced: boolean) {
    const native = entry.source.kind === "native";

    // A native denial evicts this view; other views of its repositories lose their fences. A connector's evicts the account.
    if (denied(pages) || !fenced) {
      if (native) this.#evict(key);
      else this.#cache.invalidateAccount(key.owner, key.account);

      return false;
    }

    const previous = this.#cache.get(key, entry.revision);
    const partial = retainable(pages) && (!previous || previous.coverage.retryAt !== undefined);

    if (!cacheable(pages) && !partial) {
      if (!transientFailure(pages)) this.#evict(key);

      return false;
    }

    return this.#cache.set(key, {
      rows: pages,
      coverage: partial ? { retryAt: partialRetryAt(at, pages) } : {},
      diagnostics: [],
      accessGeneration: entry.revision,
      cachedAt: at,
      verifiedAt: at,
    });
  }

  #evict(key: SourceCollectionKey) {
    this.#cache.invalidateScope(key.owner, key.account, key.scopeKey);
    this.#fences.drop(sourceCollectionKey(key));
  }

  /** The source still has the same inventory; a verified native token rotation keeps it current. */
  async #current(context: ListContext, entry: IssueSource) {
    const scope = await this.access.scope(context.owner, context.project, context.selectedId);
    const { accountId, kind } = entry.source;

    const found = scope.sources.find(
      (candidate) => candidate.source.accountId === accountId && candidate.source.kind === kind,
    );

    const current = found && narrowIssueSource(found, context.filters);

    if (
      !current ||
      sourceFingerprint(current) !== sourceFingerprint(entry) ||
      (current.revision !== entry.revision &&
        !(kind === "native" && this.github.access.rotated(accountId, entry.revision, current.revision)))
    )
      throw changedModuleList();
  }
}
