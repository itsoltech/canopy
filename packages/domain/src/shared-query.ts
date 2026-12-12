/**
 * Reads shared by every consumer of one client session (docs/ui-api.md, "Współdzielone odczyty").
 *
 * A key names one request, e.g. `ListModels` or `GetAgentEnvironment`. Consumers watching the same key share
 * one value and one request in flight. Data changes only on known events: a stream event or a mutation
 * invalidates the key or sets its value, and a watched key reads again once per burst. A read started before
 * a newer value was set is discarded, and nothing finishes into a cache after `forget` or `dispose`.
 * Unwatched values stay for a later consumer in a bounded LRU.
 */
export type QuerySnapshot<T> = {
  /** The last value read or set. A failed read keeps it. */
  readonly data: T | undefined;
  /** A read succeeded or a value was set: an empty result is loaded too. */
  readonly loaded: boolean;
  readonly loading: boolean;
  /** Why the last read failed; cleared by the next success. */
  readonly error: string;
  /** Invalidated and not read again yet. */
  readonly stale: boolean;
};

export type QueryFetch<T> = (signal: AbortSignal) => Promise<T>;

type Listener = () => void;

type Match = string | ((key: string) => boolean);

type Entry = {
  key: string;
  snapshot: QuerySnapshot<unknown>;
  watchers: Set<{ notify: Listener; fetch: QueryFetch<unknown> }>;
  inflight: { promise: Promise<unknown>; controller: AbortController; readers: number } | undefined;
  /** Grows with every `set`: a read started before it is older than the value. */
  written: number;
  /** When the value was last read or set (ms). */
  readAt: number;
  dirty: boolean;
  timer: (() => void) | undefined;
};

/** `set` takes a value or an updater; protobuf messages and plain data are never functions. */
function isUpdater<T>(value: T | ((current: T | undefined) => T)): value is (current: T | undefined) => T {
  return value instanceof Function;
}

const EMPTY: QuerySnapshot<never> = { data: undefined, loaded: false, loading: false, error: "", stale: false };

export class QueryCacheDisposed extends Error {
  constructor() {
    super("The session ended");
  }
}

export type QueryCacheOptions = {
  /** Unwatched entries kept for later consumers (LRU). */
  idle?: number;
  /** Delay that merges a burst of invalidations into one read (ms). */
  coalesceMs?: number;
  /** User-facing text for a failed read. */
  failure?: (cause: unknown) => string;
  /** A current read failed. Its owner may clear access-sensitive data before the failure is published. */
  onReadError?: (key: string, cause: unknown) => void;
  /** Per-cache time source; scheduling returns a function that cancels the callback. */
  clock?: {
    now(): number;
    schedule(callback: () => void, delayMs: number): () => void;
  };
};

export class QueryCache {
  readonly #entries = new Map<string, Entry>();
  readonly #idle: number;
  readonly #coalesceMs: number;
  readonly #failure: (cause: unknown) => string;
  readonly #onReadError: QueryCacheOptions["onReadError"];
  readonly #now: () => number;
  readonly #schedule: (callback: () => void, delayMs: number) => () => void;
  #disposed = false;

  constructor({ idle = 48, coalesceMs = 40, failure, onReadError, clock }: QueryCacheOptions = {}) {
    this.#idle = idle;
    this.#coalesceMs = coalesceMs;
    this.#onReadError = onReadError;
    this.#failure = failure ?? ((cause) => (cause instanceof Error ? cause.message : "Could not load"));
    this.#now = () => (clock ? clock.now() : Date.now());
    this.#schedule = (callback, delayMs) => {
      if (clock) return clock.schedule(callback, delayMs);
      const timer = setTimeout(callback, delayMs);

      return () => clearTimeout(timer);
    };
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  snapshot<T>(key: string): QuerySnapshot<T> {
    // SAFETY: An entry's value is only ever produced by the fetch or `set` of its own key, typed by the caller.
    return (this.#entries.get(key)?.snapshot ?? EMPTY) as QuerySnapshot<T>;
  }

  /**
   * The value, read once and shared; a loaded, current entry younger than `maxAgeMs` answers without a request.
   */
  async read<T>(key: string, fetch: QueryFetch<T>, maxAgeMs = Infinity, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();

    if (this.#disposed) throw new QueryCacheDisposed();
    const entry = this.#entry(key);

    this.#touch(entry);

    if (entry.snapshot.loaded && !entry.snapshot.stale && !entry.dirty && this.#now() - entry.readAt <= maxAgeMs)
      return this.snapshot<T>(key).data!;

    const promise = this.#load<T>(entry, fetch);
    const flight = entry.inflight!;
    flight.readers++;

    if (!signal) return promise;

    // Leaving one view releases just its read. The last reader cancels the fetch and keeps the last good snapshot.
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (--flight.readers === 0 && !entry.watchers.size && entry.inflight === flight) {
          entry.inflight = undefined;
          entry.dirty = true;
          flight.controller.abort();
          this.#publish(entry, { loading: false, stale: true });
          this.#trim();
        }

        reject(signal.reason);
      };

      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
      void promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  }

  /**
   * Keeps the key current while watched. The listener runs on every change; returns the unsubscribe.
   * `maxAgeMs` bounds staleness for data some changes of which have no event: a new watcher of an older value
   * reads again.
   */
  watch<T>(key: string, fetch: QueryFetch<T>, listener: Listener, maxAgeMs = Infinity): () => void {
    if (this.#disposed) return () => {};

    const entry = this.#entry(key);
    const watcher = { notify: listener, fetch };
    entry.watchers.add(watcher);

    if (!entry.snapshot.loaded || entry.dirty || this.#now() - entry.readAt > maxAgeMs)
      void this.#load(entry, fetch).catch(() => {});

    return () => {
      entry.watchers.delete(watcher);

      if (!entry.watchers.size) {
        this.#touch(entry);

        if (!entry.inflight) this.#trim();
      }
    };
  }

  /**
   * A value from a mutation response or a pushed event. A read already in flight is older and is dropped; a
   * watched key reads once more after it, since that read may hold other changes. A complete server projection
   * already contains those changes and suppresses that trailing read.
   */
  set<T>(key: string, value: T | ((current: T | undefined) => T), complete = false): void {
    if (this.#disposed) return;
    const entry = this.#entry(key);
    // SAFETY: The updater receives this key's value as its caller typed it.
    const current = entry.snapshot.data as T | undefined;
    const data = isUpdater(value) ? value(current) : value;
    entry.written++;
    entry.readAt = this.#now();
    // A read in flight is dropped as older; it may also carry other changes, so one more read follows it.
    entry.dirty = !complete && Boolean(entry.inflight);

    if (!entry.inflight) {
      entry.timer?.();
      entry.timer = undefined;
    }

    this.#publish(entry, { data, loaded: true, error: "", stale: false });
    this.#touch(entry);

    if (!entry.watchers.size && !entry.inflight) this.#trim();
  }

  /** Marks matching entries stale; watched ones read again once after the burst, the rest on next use. */
  invalidate(match: Match): void {
    for (const entry of this.#matching(match)) {
      entry.dirty = true;

      if (!entry.snapshot.stale) this.#publish(entry, { stale: true });

      if (!entry.watchers.size || entry.timer) continue;
      entry.timer = this.#schedule(() => {
        entry.timer = undefined;

        if (this.#entries.get(entry.key) === entry && entry.dirty && !entry.inflight) this.#refreshWatched(entry);
      }, this.#coalesceMs);
    }
  }

  /** Clears matching entries (unlink, removal); their reads in flight never land. Watched ones read again unless access was withdrawn. */
  forget(match: Match, refreshWatched = true): void {
    for (const entry of this.#matching(match)) {
      if (!entry.watchers.size) {
        this.#drop(entry);
        continue;
      }

      entry.inflight?.controller.abort();
      entry.inflight = undefined;
      entry.written++;
      entry.timer?.();
      entry.timer = undefined;
      entry.dirty = false;
      this.#publish(entry, EMPTY);

      if (refreshWatched) this.#refreshWatched(entry);
    }
  }

  /** Ends the session: nothing reads or lands afterwards. */
  dispose(): void {
    this.#disposed = true;

    for (const entry of this.#entries.values()) this.#drop(entry);
  }

  #matching(match: Match): Entry[] {
    const matches = match instanceof Function ? match : (key: string) => key === match;

    return [...this.#entries.values()].filter((entry) => matches(entry.key));
  }

  #entry(key: string): Entry {
    const existing = this.#entries.get(key);

    if (existing) return existing;

    const entry: Entry = {
      key,
      snapshot: EMPTY,
      watchers: new Set(),
      inflight: undefined,
      written: 0,
      readAt: 0,
      dirty: false,
      timer: undefined,
    };

    this.#entries.set(key, entry);

    return entry;
  }

  #refreshWatched(entry: Entry): void {
    const watcher = [...entry.watchers].at(-1);

    if (watcher) void this.#load(entry, watcher.fetch).catch(() => {});
  }

  #load<T>(entry: Entry, fetch: QueryFetch<unknown>): Promise<T> {
    if (entry.inflight) {
      // SAFETY: An entry only ever holds the result of its own key's fetch, typed by the caller of that key.
      return entry.inflight.promise as Promise<T>;
    }

    const controller = new AbortController();
    const written = entry.written;
    entry.dirty = false;
    entry.timer?.();
    entry.timer = undefined;
    this.#publish(entry, { loading: true });

    const promise = fetch(controller.signal)
      .then(
        (data) => {
          if (!this.#current(entry, controller)) throw new QueryCacheDisposed();

          // A value set meanwhile is newer than this read.
          if (entry.written === written) {
            entry.readAt = this.#now();
            this.#publish(entry, { data, loaded: true, loading: false, error: "", stale: entry.dirty });
          } else this.#publish(entry, { loading: false });

          // SAFETY: The entry's value is this key's result (read now or set meanwhile).
          return entry.snapshot.data as T;
        },
        (cause: unknown) => {
          if (!this.#current(entry, controller)) throw new QueryCacheDisposed();
          this.#onReadError?.(entry.key, cause);
          this.#publish(entry, { loading: false, error: this.#failure(cause) });
          throw cause;
        },
      )
      .finally(() => {
        if (entry.inflight?.controller !== controller) return;
        entry.inflight = undefined;

        // Invalidated while reading: one trailing read for the consumers still watching.
        if (!entry.watchers.size) this.#trim();
        else if (entry.dirty && this.#entries.get(entry.key) === entry) this.#refreshWatched(entry);
      });

    entry.inflight = { promise, controller, readers: 0 };

    return promise;
  }

  #current(entry: Entry, controller: AbortController): boolean {
    return !this.#disposed && !controller.signal.aborted && this.#entries.get(entry.key) === entry;
  }

  #drop(entry: Entry): void {
    entry.inflight?.controller.abort();
    entry.inflight = undefined;
    entry.timer?.();
    entry.timer = undefined;
    this.#entries.delete(entry.key);
  }

  /** Most recently used last; unwatched entries beyond the limit are dropped oldest first. */
  #touch(entry: Entry): void {
    if (this.#entries.get(entry.key) !== entry) return;
    this.#entries.delete(entry.key);
    this.#entries.set(entry.key, entry);
  }

  // A read can finish after the view left. Its completion must not count as another visit.
  #trim(): void {
    if (this.#entries.size <= this.#idle) return;
    let idle = 0;

    for (const entry of this.#entries.values()) if (!entry.watchers.size && !entry.inflight) idle++;

    for (const candidate of this.#entries.values()) {
      if (idle <= this.#idle) break;

      if (candidate.watchers.size || candidate.inflight) continue;
      this.#drop(candidate);
      idle--;
    }
  }

  #publish(entry: Entry, patch: Partial<QuerySnapshot<unknown>>): void {
    entry.snapshot = { ...entry.snapshot, ...patch };

    for (const watcher of entry.watchers) watcher.notify();
  }
}
