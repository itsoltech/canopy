import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Metric, Schema } from "effect";
import { githubMetrics } from "./metrics.ts";
import type { GitHubAccess } from "./access.ts";
import { GitHubApiRequest } from "./api-request.ts";
import { GitHubAdmission, type GitHubPriority, type AdmissionGateway } from "./api-admission.ts";
import { GitHubHttpFailure, githubDiagnosticReason, repositoryDenied } from "./http-failure.ts";
import { reconnect, type AccountRow } from "./records.ts";
import type { CachePayloadVersion, CacheRow } from "./store-cache.ts";
import { GitHubMemoryCache, repositoryCacheKey, type GitHubRepoScope } from "./memory-cache.ts";
import { readRepositoryBatch, type RepositoryBatch } from "./module-repository-batch.ts";
import { addAbortListener } from "node:events";

class CacheReadTimeout extends ConnectError {
  constructor() {
    super(
      "Loading GitHub data timed out. Try again.",
      Code.Unavailable,
      undefined,
      undefined,
      new GitHubHttpFailure(408, 0, undefined, "deadline_exceeded"),
    );
  }
}

export async function waitForRead<T>(reading: Promise<T>, signal: AbortSignal): Promise<T> {
  const aborted = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => aborted.reject(signal.reason));

  try {
    const value = await Promise.race([reading, aborted.promise]);
    signal.throwIfAborted();

    return value;
  } finally {
    listener[Symbol.dispose]();
  }
}

export type GitHubVariableValue =
  | string
  | number
  | boolean
  | readonly string[]
  | Readonly<Record<string, string | number | boolean | readonly string[]>>;

export interface GitHubRead {
  key: string;
  path: string;
  image?: boolean;
  attachment?: boolean;
  variables?: Readonly<Record<string, GitHubVariableValue>>;
  query?: string;
  ttl?: number;
  background?: boolean;
  priority?: GitHubPriority;
  repoScope?: GitHubRepoScope;
  /** Absolute HTTP clock deadline, shared across pages and retries. */
  deadline?: number;
  checkFence?: () => void;
  /** A multi-repository reader can salvage authorized aliases from a partial rate-limited envelope. */
  onGraphRateLimit?: (failure: GitHubHttpFailure) => void;
  /** A bounded batch already fetched this envelope through the same account and budget. */
  prefetched?: { payload: Schema.JsonObject; revision: bigint; source: CachePayloadVersion };
  signal?: AbortSignal;
  authorize?: () => Promise<void>;
  /**
   * Cache generation the caller already read for this key. A fill committed after it answers the
   * request, so an explicit refresh that arrives after another client's fill ended does not fetch again.
   */
  seen?: bigint;
  project?: (value: Schema.JsonObject, headers: Headers) => Promise<Schema.JsonObject>;
}

/** Shared durable read cache and budget. Neither endpoint nor GraphQL text comes from a client. */
const accessGateways = new WeakMap<GitHubAccess, AdmissionGateway>();

export class GitHubClient {
  readonly memory;
  readonly admission;
  readonly api;
  #flights = new Map<string, Promise<CacheRow>>();
  #controllers = new Map<string, AbortController>();
  #stopped = false;
  #nextExpirySweep = 0;
  readonly #shutdown = new AbortController();
  constructor(
    readonly access: GitHubAccess,
    readonly readTimeoutMs = 55_000,
    gateway: AdmissionGateway = accessGateways.get(access) ?? access.run,
    readonly publish?: (threads: readonly string[]) => Promise<void>,
  ) {
    accessGateways.set(access, gateway);
    this.memory = GitHubMemoryCache.for(gateway);
    this.admission = GitHubAdmission.for(gateway);
    this.api = new GitHubApiRequest(access, this.admission);
  }

  readBatch(request: RepositoryBatch) {
    return readRepositoryBatch(this, request);
  }

  async invalidateRepository(account: string, scope: GitHubRepoScope) {
    const finish = this.memory.invalidateRepository(this.access.owner, account, scope);
    let removed: readonly string[] = [];

    try {
      const { keys, changed } = await this.access.run((s) =>
        s.cacheInvalidateRepository(this.access.owner, account, scope.repositoryId, scope.repositoryName),
      );

      removed = keys;

      if (changed.length) await this.publish?.(changed);
    } finally {
      finish(new Set(removed));
    }
  }

  abort(id: string) {
    this.memory.clear(`${this.access.owner}:${id}:`);

    for (const [key, controller] of this.#controllers) if (key.startsWith(`${id}:`)) controller.abort();
  }
  async stop() {
    this.#stopped = true;
    this.#shutdown.abort();
    this.memory.clear(`${this.access.owner}:`);

    for (const controller of this.#controllers.values()) controller.abort();
    await Promise.allSettled(this.#flights.values());
  }
  async cached(row: AccountRow, key: string, repoScope?: GitHubRepoScope) {
    key = repositoryCacheKey(key, repoScope);
    const scope = `${row.owner_user_id}:${row.id}:${row.revision}:${key}`;
    const saved = (await this.access.run((s) => s.cacheRead(row, key)))[0];

    if (!saved) {
      this.memory.evict(scope);

      return undefined;
    }

    return { ...saved, payload: this.memory.read(scope, BigInt(saved.generation), saved.serialized_payload) };
  }
  async read(id: string, read: GitHubRead, force = false): Promise<CacheRow> {
    const started = performance.now();

    if (read.key.startsWith("issues:") && !read.repoScope) {
      // Older callers used opaque keys for both single- and multi-repository reads.
      const payload = await this.readUncached(id, read, read.signal ?? AbortSignal.timeout(this.readTimeoutMs));
      const at = new Date(this.access.http.now());

      return { payload, verified_at: at, expires_at: at, generation: 0n, etag: "", lease_until: null };
    }

    const key = repositoryCacheKey(read.key, read.repoScope);

    if (!read.repoScope) read = { ...read, ...(await this.#legacyScope(id, read)) };

    const fence = this.memory.capture(this.access.owner, id, read.repoScope);

    const checkFence = () => {
      fence.check();
      read.checkFence?.();
    };

    try {
      const value = await this.#read(id, { ...read, key, checkFence }, force);
      await read.authorize?.();
      await Effect.runPromise(
        Effect.all([
          Metric.update(githubMetrics.bytes, Buffer.byteLength(JSON.stringify(value.payload))),
          Metric.update(githubMetrics.latency, performance.now() - started),
        ]),
      );

      checkFence();

      return value;
    } catch (cause) {
      fence.check();

      if (read.repoScope && repositoryDenied(githubDiagnosticReason(cause)))
        await this.invalidateRepository(id, read.repoScope);
      throw cause;
    } finally {
      fence.release();
    }
  }
  /** User-scoped reads that share authentication and rate budgets without storing a response. */
  async readUncached(id: string, read: Omit<GitHubRead, "key">, signal: AbortSignal) {
    signal = AbortSignal.any([signal, this.#shutdown.signal]);
    signal.throwIfAborted();

    if (this.#stopped) throw new ConnectError("GitHub is reconnecting. Retry when connected.", Code.Unavailable);
    const fence = this.memory.capture(this.access.owner, id, read.repoScope);

    try {
      const { row } = await waitForRead(this.access.token(id), signal);

      const checkFence = () => {
        fence.check();
        read.checkFence?.();
      };

      const response = await waitForRead(this.#request(row, { ...read, checkFence }, "", signal), signal);
      fence.check();

      if (!response.value || response.row.revision !== row.revision) throw reconnect();

      return response.value;
    } catch (cause) {
      fence.check();

      if (read.repoScope && repositoryDenied(githubDiagnosticReason(cause)))
        await this.invalidateRepository(id, read.repoScope);
      throw cause;
    } finally {
      fence.release();
    }
  }
  async #legacyScope(account: string, read: GitHubRead) {
    const path = /^\/repos\/([^/?]+\/[^/?]+)/.exec(read.path)?.[1];
    const variables = read.variables;

    const repositoryName =
      path ?? (variables?.["owner"] && variables["name"] ? `${variables["owner"]}/${variables["name"]}` : "");

    const repositoryId = /^[a-z-]+:([1-9]\d*):/.exec(read.key)?.[1];

    if (repositoryId) return { repoScope: { repositoryId, ...(repositoryName && { repositoryName }) } };

    if (!repositoryName) return {};
    const rows = await this.access.run((s) => s.repositoryAccess(this.access.owner, repositoryName));
    const selected = rows.find((row) => row.id === account);

    if (selected) return { repoScope: { repositoryId: selected.repository_id, repositoryName } };

    return {};
  }

  async #read(id: string, read: GitHubRead, force: boolean, retry = true): Promise<CacheRow> {
    const { row } = await this.access.token(id);
    // An explicit refresh must not join a normal read that can still return a fresh cached value.
    const key = `${id}:${row.revision}:${force ? "refresh" : "read"}:${read.key}`;
    const old = this.#flights.get(key);

    if (old) {
      try {
        return await (read.signal ? waitForRead(old, read.signal) : old);
      } catch (cause) {
        if (!(cause instanceof CacheReadTimeout) || !retry || this.#stopped || read.signal?.aborted) throw cause;

        // One bounded replacement fill; repeated timeouts must surface rather than retry forever.
        return this.#read(id, read, force, false);
      }
    }

    if (this.#stopped) throw new ConnectError("GitHub is reconnecting. Retry when connected.", Code.Unavailable);
    const controller = new AbortController();
    this.#controllers.set(key, controller);

    // Register before cache I/O: a delayed miss must not outlive the flight it should join.
    const promise = this.#boundedRead(row, read, force, controller);

    this.#flights.set(key, promise);

    try {
      return await promise;
    } finally {
      if (this.#flights.get(key) === promise) {
        this.#flights.delete(key);
        this.#controllers.delete(key);
      }
    }
  }
  async #boundedRead(row: AccountRow, read: GitHubRead, force: boolean, controller: AbortController) {
    const timer = setTimeout(() => controller.abort(new CacheReadTimeout()), this.readTimeoutMs);
    const signal = read.signal ? AbortSignal.any([controller.signal, read.signal]) : controller.signal;

    try {
      return await waitForRead(this.#cachedRead(row, read, force, signal), signal);
    } finally {
      clearTimeout(timer);
    }
  }
  async #cachedRead(row: AccountRow, read: GitHubRead, force: boolean, signal: AbortSignal): Promise<CacheRow> {
    const cache = await this.cached(row, read.key);
    signal.throwIfAborted();
    const hit = !force && cache?.payload && Number(new Date(cache.expires_at)) > this.access.http.now();
    await Effect.runPromise(Metric.update(hit ? githubMetrics.hits : githubMetrics.misses, 1));

    if (hit) return cache;

    return this.#load(row, read, force, signal, read.seen ?? BigInt(cache?.generation ?? 0));
  }
  async #load(
    row: AccountRow,
    read: GitHubRead,
    force: boolean,
    signal: AbortSignal,
    generation: bigint,
  ): Promise<CacheRow> {
    const { run, http } = this.access;
    const lease = Bun.randomUUIDv7();
    const deadline = Date.now() + this.readTimeoutMs;
    const fillKey = `${row.owner_user_id}:${row.id}:${row.revision}:${read.key}`;
    let committed = false;

    while (
      !(
        await run((s) => {
          read.checkFence?.();
          signal.throwIfAborted();

          return s.cacheClaim(row, read.key, lease);
        })
      ).length
    ) {
      signal.throwIfAborted();

      if (Date.now() > deadline) throw new ConnectError("GitHub is busy. Retry in a moment.", Code.Unavailable);
      await this.memory.waitForFill(fillKey, signal);
      const next = await this.cached(row, read.key);

      if (next?.payload && BigInt(next.generation) > generation) return next;
    }

    try {
      const previous = await this.cached(row, read.key);
      signal.throwIfAborted();

      // Another service may have filled the cache before this caller sampled its generation.
      if (
        previous?.payload &&
        (BigInt(previous.generation) > generation || (!force && Number(new Date(previous.expires_at)) > http.now()))
      )
        return previous;
      // Release the fenced SQL lease even if an upstream transport ignores cancellation.
      const response = await waitForRead(this.#request(row, read, previous?.etag ?? "", signal), signal);

      const payload =
        response.value && read.project
          ? await waitForRead(read.project(response.value, response.headers), signal)
          : (response.value ?? previous?.payload);

      if (!payload) throw new Error("GitHub returned no content");

      if (signal.aborted || response.row.revision !== row.revision) throw reconnect();
      const unchanged = response.status === 304 && previous?.payload && !read.prefetched;

      if (!unchanged || performance.now() >= this.#nextExpirySweep) {
        const reserve = unchanged ? 0 : Buffer.byteLength(JSON.stringify(payload));
        await run((s) => s.cachePrune(row.owner_user_id, reserve));
        this.#nextExpirySweep = performance.now() + 60_000;
      }

      const saved = await run((s) => {
        read.checkFence?.();
        signal.throwIfAborted();
        const etag = response.headers.get("etag") ?? previous?.etag ?? "";
        const ttl = Math.max(read.ttl ?? 60_000, (Number(response.headers.get("x-poll-interval")) || 0) * 1000);

        // A 304 cannot grow the payload. Only renew the exact version that supplied its validator.
        return unchanged && previous
          ? s.cacheRevalidate(row, read.key, lease, previous.generation, { etag, now: http.now(), ttl })
          : s.cacheFinish(row, read.key, lease, payload, etag, http.now(), ttl, read.prefetched?.source);
      });

      if (!saved.length) throw reconnect();
      committed = true;
      const current = await this.cached(row, read.key);

      if (!current?.payload) throw reconnect();

      return current;
    } finally {
      try {
        if (!committed) await run((s) => s.cacheRelease(row, read.key, lease));
      } finally {
        this.memory.wakeFill(fillKey);
      }
    }
  }
  async #request(row: AccountRow, read: Omit<GitHubRead, "key">, etag: string, signal: AbortSignal) {
    if (read.prefetched) {
      if (read.prefetched.revision !== BigInt(row.revision)) throw reconnect();

      return { value: read.prefetched.payload, headers: new Headers(), row, status: 200 };
    }

    if (read.image) return { ...(await this.access.http.image(read.path, etag, signal)), row };

    if (read.attachment) {
      const result = await this.access.authorized(row.id, (access) =>
        this.access.http.attachment(read.path, etag, signal, access.token),
      );

      return { ...result.value, row: result.row };
    }

    return this.api.read(row, read, etag, signal);
  }
}
