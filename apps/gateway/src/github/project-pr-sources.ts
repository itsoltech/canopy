import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectorProjectPrPage, type ProjectPrConnect } from "../connectors/project-pr-provider.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { ModuleListRefresh, ModuleRefreshCapacityError } from "../module-lists/refresh.ts";
import {
  SourceCollectionCache,
  sourceCollectionKey,
  type SourceCollection,
} from "../module-lists/source-collections.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { githubDiagnosticReason } from "./http-failure.ts";
import { MODULE_PAGE_MAX_AGE_MS } from "./module-list-cache.ts";
import { ProjectPrConnectorEpochs } from "./project-pr-access.ts";
import { cachedNativePrPages, runNativePrJobs } from "./project-pr-batches.ts";
import { mergePrPages, projectPrAccessLost, projectPrFailure, type ProjectPrPage } from "./project-pr-page.ts";
import type { ProjectPrItem } from "./project-pr-query.ts";
import {
  projectPrReads,
  type ProjectPrSource,
  type ReadOptions,
  type ReadPage,
  type SourceRead,
} from "./project-pr-source-plan.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";

export { projectPrSourceLimit, type ProjectPrSource } from "./project-pr-source-plan.ts";

type PageCoverage = Omit<ProjectPrPage, "items" | "verifiedAt" | "diagnostics">;

type Collection = SourceCollection<ProjectPrItem, PageCoverage>;

type LiveCollection = Collection & { stale: boolean };

type Outcome = { page: ProjectPrPage; retry: number; access: string };

const maxOutcomes = 512;
const refreshTimeout = 8_000;
const freshMs = 30_000;

interface ReadJob {
  source: ProjectPrSource;
  force: boolean;
  background: boolean;
  signal: AbortSignal;
  progress: (page: ProjectPrPage) => void;
  finish: (page: ProjectPrPage) => void;
  fail: (cause: unknown) => void;
  numbers?: number[];
}

export const prSourceKind = (source: ProjectPrSource) => (source.access.kind === "mcp" ? "mcp" : "native");

function collectionFor(source: ProjectPrSource, page: ProjectPrPage, verifiedAt: number): Collection {
  const { state, viewerLogin, supportedFilters } = page;

  return {
    rows: page.items,
    coverage: { state, ...(viewerLogin && { viewerLogin }), ...(supportedFilters && { supportedFilters }) },
    diagnostics: page.diagnostics ?? [],
    verifiedAt,
    cachedAt: verifiedAt,
    accessGeneration: source.generation,
  };
}

function present(collection: LiveCollection, refreshing: boolean, outcome?: Outcome): ReadPage {
  const { coverage, rows, cachedAt, verifiedAt, stale, diagnostics } = collection;

  return {
    ...coverage,
    items: [...rows],
    state: outcome && coverage.state === "ready" ? "partial" : coverage.state,
    verifiedAt: timestampFromMs(verifiedAt),
    cachedAt,
    stale,
    refreshing,
    diagnostics: [...diagnostics, ...(outcome?.page.diagnostics ?? [])],
  };
}

function scopeChanged(cause: unknown) {
  return cause instanceof ConnectError && cause.code === Code.FailedPrecondition;
}

function transient(page: ProjectPrPage) {
  return page.diagnostics?.some((entry) =>
    ["deadline_exceeded", "capacity_busy", "upstream_unavailable", "rate_limited", "invalid_response"].includes(
      entry.reason,
    ),
  );
}

export class ProjectPrSources {
  readonly #previous = new Map<string, LiveCollection>();
  readonly #refresh;
  readonly #lifetime = new AbortController();
  readonly #cache;
  readonly #outcomes = new Map<string, Outcome>();

  readonly connectorEpochs = new ProjectPrConnectorEpochs();

  #sourceAccess(source: ProjectPrSource) {
    if (source.access.kind === "mcp")
      return JSON.stringify([source.access.revision, source.workspaces, this.connectorEpochs.current(source.sourceId)]);

    return source.access.kind === "native" ? source.access.read.access.account_revision : source.generation;
  }

  constructor(
    readonly prs: GitHubPullRequests,
    readonly connect: ProjectPrConnect,
    foregroundBudgetMs?: number,
  ) {
    this.#refresh = new ModuleListRefresh<ProjectPrPage>({ foregroundBudgetMs: foregroundBudgetMs ?? 1_000 });
    this.#cache = new SourceCollectionCache<ProjectPrItem, PageCoverage>({
      freshMs,
      now: () => prs.accounts.http.now(),
    });
  }

  stop() {
    this.#lifetime.abort();

    return this.#refresh.dispose();
  }

  // While a background read writes its pages, SQLite may contain only part of the new cursor chain.
  #pinned({ key, source }: SourceRead) {
    if (source.access.kind !== "native" || !source.access.fence.scope.current()) return;
    const previous = this.#previous.get(JSON.stringify([sourceCollectionKey(key), source.generation]));

    return previous && this.prs.accounts.http.now() - previous.verifiedAt <= MODULE_PAGE_MAX_AGE_MS
      ? previous
      : undefined;
  }

  async read(sources: readonly ProjectPrSource[], options: ReadOptions, caller: AbortSignal) {
    const jobs: ReadJob[] = [];
    let queued = false;

    const enqueue = (job: ReadJob) => {
      jobs.push(job);

      if (queued) return;
      queued = true;
      setImmediate(() => {
        queued = false;
        const batch = jobs.splice(0);

        void this.#run(batch, options).catch((cause) => batch.forEach((job) => job.fail(cause)));
      });
    };

    const plans = projectPrReads(sources, options);

    const missing = plans.flatMap((plan) => {
      const { source } = plan;

      if (
        "page" in plan ||
        source.access.kind !== "native" ||
        this.#cache.get(plan.key, source.generation) ||
        this.#pinned(plan)
      )
        return [];

      return [{ read: source.access.read, numbers: plan.numbers }];
    });

    const saved = missing.length ? await cachedNativePrPages(this.prs, missing, caller) : undefined;

    const pages = await Promise.all(
      plans.map(async (plan) => {
        if ("page" in plan) return plan;
        const { source } = plan;
        const page = source.access.kind === "native" ? saved?.get(source.access.read) : undefined;

        return { source, page: await this.#page(plan, page, enqueue, caller) };
      }),
    );

    caller.throwIfAborted();

    return pages;
  }

  async #page(
    plan: SourceRead,
    saved: ProjectPrPage | undefined,
    enqueue: (job: ReadJob) => void,
    caller: AbortSignal,
  ): Promise<ReadPage> {
    const { source, key, browseKey, force, numbers } = plan;
    const id = sourceCollectionKey(key);
    const flightId = JSON.stringify([id, source.generation]);
    const running = this.#refresh.isRefreshing(flightId);
    const previous = this.#outcomes.get(id);
    const currentFailure = previous?.access === this.#sourceAccess(source) ? previous : undefined;
    const denied = currentFailure && projectPrAccessLost(currentFailure.page);

    const cached = denied
      ? undefined
      : (this.#cache.get(key, source.generation) ?? this.#pinned(plan) ?? this.#restore(plan, saved));

    const now = this.prs.accounts.http.now();

    if (cached && !cached.stale && !force) return present(cached, running);

    if (!running && !force && currentFailure && currentFailure.retry > now)
      return cached ? present(cached, false, currentFailure) : currentFailure.page;

    const reuse = numbers && !force && !denied ? this.#cache.get(browseKey, source.generation) : undefined;
    const linkedNumbers = new Set(numbers);
    const seedRows = reuse && !reuse.stale ? reuse.rows.filter((row) => linkedNumbers.has(row.number)) : [];
    const included = new Set(seedRows.map((row) => row.number));
    const missing = numbers?.filter((number) => !included.has(number));

    const seed =
      reuse && seedRows.length
        ? {
            ...present({ ...reuse, rows: seedRows }, false),
            state: "ready",
            diagnostics: reuse.diagnostics.filter((entry) => entry.reason === "metadata_unavailable"),
          }
        : undefined;

    const background = !!cached?.stale && !force;

    try {
      const flight = detachDatabaseScope(() =>
        this.#refresh.start(flightId, async (signal) => {
          await source.authorize();
          signal.throwIfAborted();

          if (background && cached && source.access.kind === "native") this.#previous.set(flightId, cached);

          try {
            const page = await this.#load(plan, background, signal, enqueue, flightId, missing, seed).catch((cause) => {
              if (scopeChanged(cause) || signal.aborted) throw cause;

              return projectPrFailure(cause, source.repository);
            });

            // A confirmed denial must revoke other views even if the flight has just ended.
            if (!projectPrAccessLost(page)) {
              await source.authorize();
              signal.throwIfAborted();
            }

            this.#remember(key, source, cached, page);

            return page;
          } finally {
            if (this.#previous.get(flightId) === cached) this.#previous.delete(flightId);
          }
        }),
      );

      if (background && cached) return present(cached, true, currentFailure);
      const result = await this.#refresh.wait(flight, { signal: caller });

      if (result.status === "completed") {
        const updated = this.#cache.get(key, source.generation) ?? (transient(result.value) ? cached : undefined);

        if (updated && !projectPrAccessLost(result.value)) return present(updated, false, this.#outcomes.get(id));

        return result.value;
      }

      const progress = this.#progress.get(flightId);

      return cached
        ? present(cached, true, currentFailure)
        : progress
          ? {
              ...progress,
              state: "partial",
              refreshing: true,
              ...(progress.verifiedAt && { cachedAt: timestampMs(progress.verifiedAt) }),
            }
          : { items: [], state: "refreshing", refreshing: true };
    } catch (cause) {
      caller.throwIfAborted();

      if (scopeChanged(cause)) return projectPrFailure(cause, source.repository);
      const reason = cause instanceof ModuleRefreshCapacityError ? "capacity_busy" : githubDiagnosticReason(cause);
      const page = projectPrFailure(cause, source.repository, reason);

      return cached && !projectPrAccessLost(page)
        ? {
            ...present(cached, false),
            diagnostics: [...cached.diagnostics, ...(page.diagnostics ?? [])],
          }
        : page;
    }
  }

  readonly #progress = new Map<string, ProjectPrPage>();

  async #load(
    { source, force }: SourceRead,
    background: boolean,
    signal: AbortSignal,
    enqueue: (job: ReadJob) => void,
    id: string,
    numbers?: number[],
    seed?: ProjectPrPage,
  ) {
    if (numbers?.length === 0 && seed) return seed;
    const { promise, resolve, reject } = Promise.withResolvers<ProjectPrPage>();
    enqueue({
      source,
      force,
      background,
      signal,
      ...(numbers && { numbers }),
      finish: (page) => resolve(seed ? mergePrPages(seed, page) : page),
      fail: reject,
      progress: (page) => this.#progress.set(id, page),
    });

    try {
      return await promise;
    } finally {
      this.#progress.delete(id);
    }
  }

  #restore({ source, key }: SourceRead, page?: ProjectPrPage): LiveCollection | undefined {
    if (!page?.verifiedAt || source.access.kind !== "native" || !source.access.fence.scope.current()) return;
    const verifiedAt = timestampMs(page.verifiedAt);
    const age = this.prs.accounts.http.now() - verifiedAt;

    if (!Number.isFinite(age) || age < 0) return;

    const collection = collectionFor(source, page, verifiedAt);

    // SQLite retains verified pages longer than the in-memory collection. Never renew their age.
    this.#cache.set(key, collection);

    return { ...collection, stale: age >= freshMs };
  }

  #remember(
    key: Parameters<typeof sourceCollectionKey>[0],
    source: ProjectPrSource,
    cached: LiveCollection | undefined,
    page: ProjectPrPage,
  ) {
    const id = sourceCollectionKey(key);
    const diagnostics = page.diagnostics ?? [];

    const keepPrevious =
      cached &&
      !projectPrAccessLost(page) &&
      (cached.coverage.state === "ready" || !page.verifiedAt) &&
      transient(page);

    if (source.access.kind === "mcp") {
      if (source.access.epoch !== this.connectorEpochs.current(source.sourceId)) return;

      if (projectPrAccessLost(page)) {
        this.connectorEpochs.invalidate(source.sourceId);
        this.#cache.invalidateAccount(key.owner, key.account);
      }
    } else if (projectPrAccessLost(page)) this.#cache.invalidateScope(key.owner, key.account, key.scopeKey);

    if (!page.verifiedAt || keepPrevious || transient(page)) {
      const retryAt = diagnostics.reduce(
        (latest, entry) => Math.max(latest, entry.retryAt ? timestampMs(entry.retryAt) : 0),
        0,
      );

      this.#outcomes.delete(id);
      this.#outcomes.set(id, {
        page: { ...page, items: [] },
        retry: Math.max(retryAt, this.prs.accounts.http.now() + 5_000),
        access: this.#sourceAccess(source),
      });

      while (this.#outcomes.size > maxOutcomes) {
        const oldest = this.#outcomes.keys().next().value;

        if (oldest === undefined) break;
        this.#outcomes.delete(oldest);
      }
    } else this.#outcomes.delete(id);

    if (!page.verifiedAt || keepPrevious || projectPrAccessLost(page)) return;
    this.#cache.set(key, collectionFor(source, page, timestampMs(page.verifiedAt)));
  }

  async #run(jobs: ReadJob[], options: ReadOptions) {
    const control = {
      signal: AbortSignal.any([this.#lifetime.signal, AbortSignal.timeout(refreshTimeout)]),
      deadline: this.prs.accounts.http.now() + refreshTimeout,
    };

    const connector = jobs.filter((job) => job.source.access.kind === "mcp");

    const native = jobs.flatMap((job) => {
      const { access } = job.source;

      if (access.kind !== "native") return [];
      const read = { ...access.read, force: job.force, background: job.background };

      return [{ ...job, read, numbers: job.numbers }];
    });

    await Promise.all([
      readSourcePages(connector, async (job) => {
        const { source, signal } = job;

        if (source.access.kind !== "mcp") return;

        try {
          const { id, revision } = source.access;
          job.finish(
            await connectorProjectPrPage(
              this.connect,
              {
                owner: options.owner,
                id,
                revision,
                repository: source.repository,
              },
              options.state,
              () => this.prs.accounts.http.now(),
              signal,
            ),
          );
        } catch (cause) {
          job.fail(cause);
        }
      }),
      runNativePrJobs(this.prs, native, control),
    ]);
  }
}
