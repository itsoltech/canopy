import type { ProfileModels, ui } from "@canopy/contracts";
import type { mobileClient } from "../../api/client";

const empty: ProfileModels[] = [];
const FAILURE_BACKOFF_MS = 30_000;

/**
 * One pairing's catalogs: synchronous reads for composers and shared requests while the list preloads them.
 * A worker's catalog is read once; afterwards the overview stream pushes its new lists (`models`). A gap in the
 * stream makes every catalog stale: the ones in use read again, the rest on next use.
 */
export class ModelCatalogCache {
  #profiles = new Map<string, ProfileModels[]>();
  #pending = new Map<string, Promise<void>>();
  #batchPending: Promise<void> | undefined;
  #failedUntil = new Map<string, number>();
  #stale = new Set<string>();
  #watched = new Map<string, number>();
  #listeners = new Set<() => void>();

  constructor(readonly api: ReturnType<typeof mobileClient>["api"] | undefined) {}

  peek(workerId: string | undefined) {
    return workerId ? (this.#profiles.get(workerId) ?? empty) : empty;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => this.#listeners.delete(listener);
  };

  /** A pushed catalog replaces the stored one; a read in flight is older and is dropped. */
  apply(models: ui.WorkerModels) {
    this.#pending.delete(models.workerId);
    this.#failedUntil.delete(models.workerId);
    this.#stale.delete(models.workerId);
    this.#profiles.set(models.workerId, models.profiles);

    for (const listener of this.#listeners) listener();
  }

  /** Keeps the worker's catalog current while a composer or picker shows it; returns the release. */
  watch(workerId: string) {
    this.#watched.set(workerId, (this.#watched.get(workerId) ?? 0) + 1);

    return () => {
      const count = (this.#watched.get(workerId) ?? 1) - 1;

      if (count > 0) this.#watched.set(workerId, count);
      else this.#watched.delete(workerId);
    };
  }

  invalidate() {
    this.#failedUntil.clear();

    for (const workerId of this.#profiles.keys()) this.#stale.add(workerId);

    for (const workerId of this.#watched.keys()) void this.load(workerId).catch(() => {});
  }

  /** Batch-warm workers that have never been loaded yet, preserving lazy invalidation on reconnect. */
  loadAll(workerIds: readonly string[]): Promise<void> {
    if (!this.api || !workerIds.length) return Promise.resolve();
    const now = Date.now();

    const missing = workerIds.filter(
      (id) => !this.#profiles.has(id) && !this.#pending.has(id) && (this.#failedUntil.get(id) ?? 0) <= now,
    );

    if (!missing.length) return this.#batchPending ?? Promise.resolve();

    if (this.#batchPending) return this.#batchPending;

    const request = this.api
      .listModels({}, { timeoutMs: 10_000 })
      .then((result) => {
        const returned = new Set<string>();

        for (const worker of result.workers) {
          returned.add(worker.workerId);
          this.#failedUntil.delete(worker.workerId);
          this.#stale.delete(worker.workerId);
          this.#profiles.set(worker.workerId, worker.profiles);
        }

        const retryAt = Date.now() + FAILURE_BACKOFF_MS;

        for (const id of missing) {
          if (!returned.has(id)) this.#failedUntil.set(id, retryAt);
        }

        if (returned.size) {
          for (const listener of this.#listeners) listener();
        }
      })
      .catch(() => {
        const retryAt = Date.now() + FAILURE_BACKOFF_MS;

        for (const id of missing) this.#failedUntil.set(id, retryAt);
      })
      .finally(() => {
        if (this.#batchPending === request) this.#batchPending = undefined;
      });

    this.#batchPending = request;

    return request;
  }

  load(workerId: string): Promise<void> {
    if (!this.api) return Promise.resolve();

    const pending = this.#pending.get(workerId);

    if (pending) return pending;

    if (this.#profiles.has(workerId) && !this.#stale.has(workerId)) return Promise.resolve();
    this.#stale.delete(workerId);

    const request = this.api
      .listModels({ workerId }, { timeoutMs: 10_000 })
      .then((result) => {
        // A pushed catalog replaced this read meanwhile.
        if (this.#pending.get(workerId) !== request) return;
        this.#failedUntil.delete(workerId);
        this.#profiles.set(
          workerId,
          result.workers.flatMap((worker) => worker.profiles),
        );

        for (const listener of this.#listeners) listener();
      })
      .catch((cause) => {
        this.#failedUntil.set(workerId, Date.now() + FAILURE_BACKOFF_MS);
        throw cause;
      })
      .finally(() => {
        if (this.#pending.get(workerId) === request) this.#pending.delete(workerId);
      });

    this.#pending.set(workerId, request);

    return request;
  }
}
