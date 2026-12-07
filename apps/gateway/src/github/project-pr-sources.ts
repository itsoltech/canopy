import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectorProjectPrPage, type ProjectPrConnect } from "../connectors/project-pr-provider.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import { ModuleListRefresh, ModuleRefreshCapacityError } from "../module-lists/refresh.ts";
import {
  SourceCollectionCache,
  sourceCollectionKey,
  type SourceCollection,
} from "../module-lists/source-collections.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { githubDiagnosticReason } from "./http-failure.ts";
import { ProjectPrConnectorEpochs, type ProjectPrFences, type RepositoryScope } from "./project-pr-access.ts";
import {
  mergePrPages,
  runNativePrBrowse,
  runNativePrLinked,
  projectPrAccessLost,
  projectPrFailure,
  type ProjectPrPage,
} from "./project-pr-page.ts";
import { type NativePrBrowse, type NativePrLinked, type ProjectPrItem } from "./project-pr-query.ts";
import { prBrowseState, type ProjectPrState } from "./project-pr-state.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";

type Fence = ReturnType<ProjectPrFences["capture"]>;

type PageCoverage = Omit<ProjectPrPage, "items" | "verifiedAt" | "diagnostics">;

type Collection = SourceCollection<ProjectPrItem, PageCoverage>;

type LiveCollection = Collection & { stale: boolean };

type ReadPage = ProjectPrPage & { cachedAt?: number; stale?: boolean; refreshing?: boolean };

type Outcome = { page: ProjectPrPage; retry: number; access: string };

export const projectPrSourceLimit = 24;
const maxOutcomes = 512;
const refreshTimeout = 8_000;
const maxLinkedBatchSize = 10;

export interface ProjectPrSource {
  repository: string;
  sourceId: string;
  repositoryKey: string;
  label: string;
  workspaces: RepositoryScope["workspaces"];
  generation: string;
  access:
    | { kind: "native"; read: NativePrBrowse; fence: Fence }
    | { kind: "mcp"; id: string; revision: string; epoch: number }
    | { kind: "unavailable"; diagnostic: SourceDiagnostic };
  authorize: () => Promise<void>;
}

interface ReadOptions {
  owner: string;
  scope: string;
  state: ProjectPrState;
  refresh: boolean;
  refreshSourceIds: readonly string[];
  links?: ReadonlyMap<string, readonly { number: number }[]>;
}

interface ReadJob {
  source: ProjectPrSource;
  force: boolean;
  signal: AbortSignal;
  progress: (page: ProjectPrPage) => void;
  finish: (page: ProjectPrPage) => void;
  fail: (cause: unknown) => void;
  numbers?: number[];
}

const setupStates: Partial<Record<SourceDiagnostic["reason"], string>> = {
  source_limit: "partial",
  catalogue_refreshing: "refreshing",
  repository_not_installed: "installation_required",
  repository_not_selected: "installation_required",
  installation_suspended: "installation_required",
  account_disconnected: "account_required",
  account_selection_required: "account_required",
};

function setupPage(issue: SourceDiagnostic): ReadPage {
  const reason = issue.reason;

  const state = setupStates[reason] ?? "unavailable";

  return { items: [], state, diagnostics: [issue], refreshing: state === "refreshing" };
}

export const prSourceKind = (source: ProjectPrSource) => (source.access.kind === "mcp" ? "mcp" : "native");

function prCoverage(page: ProjectPrPage): PageCoverage {
  const { state, viewerLogin, supportedFilters } = page;

  return { state, ...(viewerLogin && { viewerLogin }), ...(supportedFilters && { supportedFilters }) };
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
  readonly #refresh = new ModuleListRefresh<ProjectPrPage>();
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
  ) {
    this.#cache = new SourceCollectionCache<ProjectPrItem, PageCoverage>({ now: () => prs.accounts.http.now() });
  }

  stop() {
    this.#lifetime.abort();

    return this.#refresh.dispose();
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

    const selected = new Set(options.refreshSourceIds);
    let candidates = 0;

    const pages = await Promise.all(
      sources.map(async (source) => {
        let page: ReadPage;

        if (source.access.kind === "unavailable") page = setupPage(source.access.diagnostic);
        else if ((source.access.kind !== "mcp" || !options.links) && candidates++ >= projectPrSourceLimit)
          page = {
            items: [],
            state: "partial",
            diagnostics: [
              diagnostic("source_limit", {
                subject: source.repository,
                unit: "sources",
                omittedCount: 1,
              }),
            ],
          };
        else {
          const force = selected.size ? selected.has(source.sourceId) : options.refresh;
          page = await this.#page(source, options, force, enqueue, caller);
        }

        return { source, page };
      }),
    );

    caller.throwIfAborted();

    return pages;
  }

  async #page(
    source: ProjectPrSource,
    options: ReadOptions,
    force: boolean,
    enqueue: (job: ReadJob) => void,
    caller: AbortSignal,
  ): Promise<ReadPage> {
    const browse = source.access.kind === "native" ? prBrowseState(options.state) : options.state;
    const account = source.access.kind === "native" ? source.access.read.access.account_id : source.sourceId;
    const base = JSON.stringify([options.scope, source.sourceId, browse]);
    const browseKey = { owner: options.owner, account, scopeKey: base };

    const numbers =
      options.links
        ?.get(`${source.repository}:${source.repositoryKey}`)
        ?.map((row) => row.number)
        .sort((a, b) => a - b) ?? [];

    const key = options.links
      ? { ...browseKey, scopeKey: JSON.stringify([options.scope, source.sourceId, "linked", numbers]) }
      : browseKey;

    const linked = Boolean(options.links);

    if (linked && source.access.kind === "mcp")
      return {
        state: "partial",
        items: [],
        diagnostics: [
          diagnostic("filter_unsupported", {
            subject: source.repository,
            filters: ["linked_only"],
          }),
        ],
      };

    if (linked && !numbers.length)
      return { state: "ready", items: [], supportedFilters: ["state", "query", "repository", "linked_only"] };

    const cached = this.#cache.get(key, source.generation);
    const id = sourceCollectionKey(key);
    const flightId = JSON.stringify([id, source.generation]);
    const running = this.#refresh.isRefreshing(flightId);
    const previous = this.#outcomes.get(id);
    const currentFailure = previous?.access === this.#sourceAccess(source) ? previous : undefined;
    const now = this.prs.accounts.http.now();

    if (cached && !cached.stale && !force) return present(cached, running);

    if (!running && !force && currentFailure && currentFailure.retry > now)
      return cached ? present(cached, false, currentFailure) : currentFailure.page;

    const reuse = linked && !force ? this.#cache.get(browseKey, source.generation) : undefined;
    const linkedNumbers = new Set(numbers);
    const seedRows = reuse && !reuse.stale ? reuse.rows.filter((row) => linkedNumbers.has(row.number)) : [];
    const included = new Set(seedRows.map((row) => row.number));
    const missing = linked ? numbers.filter((number) => !included.has(number)) : undefined;

    const seed =
      reuse && seedRows.length
        ? {
            ...present({ ...reuse, rows: seedRows }, false),
            state: "ready",
            diagnostics: reuse.diagnostics.filter((entry) => entry.reason === "metadata_unavailable"),
          }
        : undefined;

    try {
      const flight = detachDatabaseScope(() =>
        this.#refresh.start(flightId, async (signal) => {
          await source.authorize();
          signal.throwIfAborted();

          const page = await this.#load(source, force, signal, enqueue, flightId, missing, seed).catch((cause) => {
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
        }),
      );

      if (cached?.stale && !force) return present(cached, true, currentFailure);
      const result = await this.#refresh.wait(flight, { signal: caller });

      if (result.status === "completed") {
        const updated = this.#cache.get(key, source.generation);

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
    source: ProjectPrSource,
    force: boolean,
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

  #remember(
    key: Parameters<typeof sourceCollectionKey>[0],
    source: ProjectPrSource,
    cached: LiveCollection | undefined,
    page: ProjectPrPage,
  ) {
    const id = sourceCollectionKey(key);
    const generation = source.generation;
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
    const verifiedAt = timestampMs(page.verifiedAt);

    this.#cache.set(key, {
      rows: page.items,
      coverage: prCoverage(page),
      diagnostics,
      verifiedAt,
      cachedAt: verifiedAt,
      accessGeneration: generation,
    });
  }

  async #run(jobs: ReadJob[], options: ReadOptions) {
    const control = {
      signal: AbortSignal.any([this.#lifetime.signal, AbortSignal.timeout(refreshTimeout)]),
      deadline: this.prs.accounts.http.now() + refreshTimeout,
    };

    const byJob = new Map<NativePrBrowse, ReadJob>();
    const connector: ReadJob[] = [];
    const linked: NativePrLinked[] = [];
    const linkedJobs = new Map<NativePrLinked, ReadJob>();

    for (const job of jobs) {
      if (job.source.access.kind === "mcp") connector.push(job);
      else if (job.source.access.kind === "native") {
        const read = { ...job.source.access.read, authorize: job.source.authorize, force: job.force };

        if (!job.numbers) byJob.set(read, job);
        else
          for (let i = 0; i < job.numbers.length; i += maxLinkedBatchSize) {
            const chunk = { ...read, numbers: job.numbers.slice(i, i + maxLinkedBatchSize) };
            linked.push(chunk);
            linkedJobs.set(chunk, job);
          }
      }
    }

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
      runNativePrBrowse(this.prs, byJob, control),
      runNativePrLinked(this.prs, linked, linkedJobs, control),
    ]);
  }
}
