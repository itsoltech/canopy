import {
  equals,
  toJson,
  toJsonString,
  type DescMessage,
  type JsonValue as ProtoJsonValue,
  type MessageShape,
} from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { nodeRef } from "@canopy/domain/computers";
import { QueryCache, QueryCacheDisposed, type QueryFetch } from "@canopy/domain/shared-query";
import { OverviewInvalidation } from "@canopy/domain/shared-query-events";
import { workerUpdateSignature } from "@canopy/domain/update-checks";

const MAX_ENTRIES = 64;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TRANSIENT = 128;
const encoder = new TextEncoder();

export type BffReadProjection =
  | { readonly key: string; readonly type: string; readonly value: ProtoJsonValue }
  | { readonly key: string; readonly refresh: true; readonly prefix?: true }
  | { readonly key: string; readonly reset: true; readonly prefix?: true };

type Listener = (frame: BffReadProjection) => void;

type Eviction = "capacity" | "oversized" | "private";

type Entry = {
  readonly key: string;
  stop: () => void;
  bytes: number;
  serialized: string;
  frame: Extract<BffReadProjection, { value: ProtoJsonValue }> | undefined;
};

/**
 * The BFF's owner-scoped, reactive read cache. Read closures stay at the route boundary so this class is usable by
 * both the embedded gateway web app and the desktop controller without importing gateway configuration.
 */
export class BffReads {
  readonly #queries = new QueryCache({ idle: MAX_ENTRIES });
  readonly #invalidation = new OverviewInvalidation(this.#queries, undefined, (prefixes) =>
    this.#refreshTransient(prefixes),
  );
  readonly #entries = new Map<string, Entry>();
  readonly #transient = new Map<string, boolean>();
  readonly #spilledPrefixes = new Set<string>();
  readonly #workers = new Map<string, string>();
  readonly #computers = new Map<string, ui.LinkedComputer>();
  readonly #listeners = new Set<Listener>();
  readonly #pendingReads = new Map<() => void, string>();
  #encodedBytes = 0;
  #hasSnapshot = false;
  #closed = false;

  constructor(private readonly threadNode: (id: string) => string | undefined = () => undefined) {}

  /** Reads a protobuf response once per key while it fits the bounded reactive cache. */
  async read<D extends DescMessage>(
    key: string,
    schema: D,
    fetch: QueryFetch<MessageShape<D>>,
    maxAgeMs?: number,
  ): Promise<MessageShape<D>> {
    if (this.#closed) throw new QueryCacheDisposed();

    // QueryCache owns the shared RPC and every refresh. Only reads outside it need their own controller.
    const uncached = this.#uncached(key) ? new AbortController() : undefined;

    if (!uncached && this.#queries.snapshot<MessageShape<D>>(key).error) this.#queries.invalidate(key);

    const { promise, resolve, reject } = Promise.withResolvers<MessageShape<D>>();
    let cancelled = false;

    const cancel = () => {
      cancelled = true;
      reject(new QueryCacheDisposed());
      uncached?.abort();
    };

    this.#pendingReads.set(cancel, key);

    try {
      const read = uncached ? fetch(uncached.signal) : this.#queries.read(key, fetch, maxAgeMs);
      void read.then(resolve, reject);
      const result = await promise;

      if (cancelled) throw new QueryCacheDisposed();

      if (uncached) return result;
      const entry = this.#watch(key, schema, fetch);

      if (entry && !entry.frame) this.#publish(entry, schema, result);

      return result;
    } finally {
      this.#pendingReads.delete(cancel);
    }
  }

  /** Applies one owner-scoped overview event to the shared reads. */
  apply(update: ui.OverviewUpdate, resetSnapshot = true): void {
    if (this.#closed || !update.change.case) return;
    const change = update.change;

    if (change.case === "mobileSnapshot") {
      this.#seedPresence(change.value.overview?.workers ?? [], change.value.overview?.computers ?? []);

      if (resetSnapshot) this.#resetPrivate();

      this.#invalidation.synced(
        change.value.overview?.workers ?? [],
        change.value.threads,
        resetSnapshot ? this.#hasSnapshot : true,
      );
      this.#hasSnapshot = true;

      return;
    }

    if (this.#privateBoundary(change))
      this.#resetPrivate(change.case === "computerSnapshot" ? this.#peerPrivate(change.value.nodeId) : privateKey);
    const presenceChanged = this.#presenceChanged(change);
    this.#invalidation.apply(update, false);
    this.#invalidateExtra(change.case, update, presenceChanged);
  }

  /** Adds a route or connector notice invalidation to the same reactive cache. */
  invalidate(key: string): void {
    if (this.#closed) return;
    this.#queries.invalidate(key);

    if (this.#transient.has(key) || this.#spilledPrefixes.has(managedPrefix(key) ?? ""))
      this.#broadcast({ key, refresh: true });
  }

  /** A delayed replay must skip projections superseded or revoked before delivery. */
  current(frame: BffReadProjection): boolean {
    return this.#entries.get(frame.key)?.frame === frame;
  }

  listen(listener: Listener, replay = listener): () => void {
    if (this.#closed) return () => {};

    this.#listeners.add(listener);

    for (const entry of this.#entries.values()) if (entry.frame) this.#emit(replay, entry.frame);

    return () => this.#listeners.delete(listener);
  }

  /** Ends the cache generation and fences every late fetch completion. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;

    for (const cancel of this.#pendingReads.keys()) cancel();

    this.#pendingReads.clear();
    this.#queries.dispose();
    this.#entries.clear();
    this.#transient.clear();
    this.#spilledPrefixes.clear();
    this.#listeners.clear();
    this.#encodedBytes = 0;
  }

  #watch<D extends DescMessage>(key: string, schema: D, fetch: QueryFetch<MessageShape<D>>): Entry | undefined {
    const existing = this.#entries.get(key);

    if (existing) {
      this.#touch(existing);

      return existing;
    }

    const entry: Entry = { key, stop: () => {}, bytes: 0, serialized: "", frame: undefined };
    const listener = () => this.#publishSnapshot(entry, schema);
    entry.stop = this.#queries.watch(key, fetch, listener);
    this.#entries.set(key, entry);
    this.#transient.delete(key);
    this.#touch(entry);
    this.#trim(entry);

    return this.#entries.get(key) === entry ? entry : undefined;
  }

  #publishSnapshot<D extends DescMessage>(entry: Entry, schema: D): void {
    if (this.#closed || this.#entries.get(entry.key) !== entry) return;
    const snapshot = this.#queries.snapshot<MessageShape<D>>(entry.key);

    if (!snapshot.loaded || snapshot.loading || snapshot.stale || snapshot.error || !snapshot.data) return;
    this.#publish(entry, schema, snapshot.data);
  }

  #publish<D extends DescMessage>(entry: Entry, schema: D, data: MessageShape<D>): void {
    if (this.#entries.get(entry.key) !== entry) return;
    const serialized = toJsonString(schema, data);
    const bytes = encoder.encode(serialized).byteLength;

    if (bytes > MAX_BYTES) {
      this.#evict(entry, "oversized");

      return;
    }

    if (entry.serialized === serialized) {
      this.#touch(entry);

      return;
    }

    this.#encodedBytes -= entry.bytes;
    entry.bytes = bytes;
    entry.serialized = serialized;
    entry.frame = { key: entry.key, type: schema.typeName, value: toJson(schema, data) };
    this.#encodedBytes += bytes;
    this.#touch(entry);
    this.#trim(entry);

    if (this.#entries.get(entry.key) === entry && entry.frame) this.#broadcast(entry.frame);
  }

  #trim(preferred: Entry): void {
    while (this.#entries.size > MAX_ENTRIES || this.#encodedBytes > MAX_BYTES) {
      const candidate = [...this.#entries.values()].find((entry) => entry !== preferred) ?? preferred;
      this.#evict(candidate, "capacity");
    }
  }

  #evict(entry: Entry, reason: Eviction): void {
    if (this.#entries.get(entry.key) !== entry) return;
    this.#entries.delete(entry.key);
    this.#encodedBytes -= entry.bytes;
    entry.stop();
    entry.frame = undefined;
    entry.serialized = "";
    entry.bytes = 0;

    if (reason !== "private") this.#markTransient(entry.key, reason === "oversized");

    this.#queries.forget(entry.key);
  }

  #resetPrivate(matches = privateKey): void {
    const spilled = [...this.#spilledPrefixes].filter(matches);
    const covered = (key: string) => spilled.some((prefix) => named(key, prefix));
    const reset = (key: string) => matches(key) || covered(key);
    const keys = new Set([...this.#entries.keys(), ...this.#transient.keys()].filter(reset));

    for (const [cancel, key] of this.#pendingReads) if (reset(key)) cancel();
    this.#queries.forget((key) => reset(key) && !this.#entries.has(key));

    for (const key of keys) {
      const entry = this.#entries.get(key);

      if (entry) this.#evict(entry, "private");
      this.#transient.delete(key);

      if (!covered(key)) this.#broadcast({ key, reset: true });
    }

    for (const prefix of spilled) {
      this.#spilledPrefixes.delete(prefix);
      this.#broadcast({ key: prefix, reset: true, prefix: true });
    }
  }

  #peerPrivate(nodeId: string): (key: string) => boolean {
    return (key) => {
      if (!privateKey(key)) return false;
      const [method, id] = key.split(":");

      if (!id || method === "GetPullRequest") return true;
      const home = this.threadNode(id);

      // Unknown ids may be archived, moved, or removed from the incoming snapshot.
      return home === undefined || nodeRef(home) === nodeRef(nodeId);
    };
  }

  #invalidateExtra(
    change: NonNullable<ui.OverviewUpdate["change"]["case"]>,
    update: ui.OverviewUpdate,
    presenceChanged: boolean,
  ): void {
    if (change === "bot" || change === "botRemoved") this.#invalidateNamed("ListBots");

    if (change === "updatesChanged" || change === "agentEnvironmentChanged") this.#invalidateNamed("GetUpdates");

    if (change === "proxyAccounts") this.#refreshTransient(["ListProxies"]);

    if (
      [
        "computer",
        "computerRemoved",
        "computerSnapshot",
        "desktopUpdate",
        "gatewayDeparture",
        "worker",
        "workerRemoved",
      ].includes(change) &&
      ((change !== "computer" && change !== "worker") || presenceChanged)
    )
      this.#invalidateNamed("GetUpdates");

    if (change === "linkedReadCompleted" && update.change.value === "GetComputerUpdates")
      this.#invalidateNamed("GetUpdates");
  }

  #invalidateNamed(prefix: string): void {
    this.#queries.invalidate((key) => named(key, prefix));
    this.#refreshTransient([prefix]);
  }

  #refreshTransient(prefixes?: readonly string[]): void {
    // Keep an overflow marker until a privacy reset. Unwatched renderer entries can hold their old values.
    const spilled = [...this.#spilledPrefixes].flatMap((scope) => {
      if (!prefixes || prefixes.some((prefix) => named(scope, prefix))) return [scope];

      return prefixes.filter((prefix) => named(prefix, scope));
    });

    for (const scope of spilled) this.#broadcast({ key: scope, refresh: true, prefix: true });

    for (const key of this.#transient.keys()) {
      if ((prefixes && !prefixes.some((prefix) => named(key, prefix))) || spilled.some((scope) => named(key, scope)))
        continue;
      this.#broadcast({ key, refresh: true });
    }
  }

  #privateBoundary(change: ui.OverviewUpdate["change"]): boolean {
    if (["computerSnapshot", "computerRemoved"].includes(change.case ?? "")) return true;

    if (change.case === "mobileDevice") return Boolean(change.value.revokedAt);

    if (change.case === "mobilePairing") return Boolean(change.value.revokedAt);

    return false;
  }

  #seedPresence(workers: readonly ui.Worker[], computers: readonly ui.LinkedComputer[]): void {
    this.#workers.clear();
    this.#computers.clear();

    for (const worker of workers) this.#workers.set(worker.id, workerUpdateSignature(worker));

    for (const computer of computers) this.#computers.set(computer.nodeId, withoutLastSeen(computer));
  }

  #presenceChanged(change: ui.OverviewUpdate["change"]): boolean {
    if (change.case === "worker") {
      const signature = workerUpdateSignature(change.value);
      const previous = this.#workers.get(change.value.id);
      this.#workers.set(change.value.id, signature);

      return previous !== undefined && previous !== signature;
    }

    if (change.case === "computer") {
      const current = withoutLastSeen(change.value);
      const previous = this.#computers.get(change.value.nodeId);
      this.#computers.set(change.value.nodeId, current);

      return previous === undefined || !equals(ui.LinkedComputerSchema, previous, current);
    }

    if (change.case === "workerRemoved") return this.#workers.delete(change.value);

    if (change.case === "computerRemoved") return this.#computers.delete(change.value);

    return true;
  }

  #uncached(key: string): boolean {
    const transient = this.#transient.get(key);

    if (transient === undefined) return false;

    if (!transient && this.#entries.size < MAX_ENTRIES) {
      this.#transient.delete(key);

      return false;
    }

    return true;
  }

  #markTransient(key: string, oversized: boolean): void {
    this.#transient.delete(key);
    this.#transient.set(key, oversized);

    while (this.#transient.size > MAX_TRANSIENT) {
      const dropped = this.#transient.keys().next().value!;
      this.#transient.delete(dropped);
      const prefix = managedPrefix(dropped);

      if (prefix) this.#spilledPrefixes.add(prefix);
    }
  }

  #touch(entry: Entry): void {
    if (this.#entries.get(entry.key) !== entry) return;
    this.#entries.delete(entry.key);
    this.#entries.set(entry.key, entry);
  }

  #broadcast(frame: BffReadProjection): void {
    for (const listener of this.#listeners) this.#emit(listener, frame);
  }

  #emit(listener: Listener, frame: BffReadProjection): void {
    try {
      listener(frame);
    } catch {
      // A browser subscriber cannot terminate the owner-scoped cache.
    }
  }
}

function named(key: string, prefix: string): boolean {
  return key.split("+").some((part) => part === prefix || part.startsWith(`${prefix}:`));
}

function managedPrefix(key: string): string | undefined {
  const separator = key.indexOf(":");
  const prefix = separator < 0 ? key : key.slice(0, separator);

  return [
    "GetPullRequest",
    "ListThreadPullRequests",
    "GetThreadPanel",
    "ListProxies",
    "ListModels",
    "ListBots",
    "GetUpdates",
  ].includes(prefix)
    ? prefix
    : undefined;
}

function withoutLastSeen(computer: ui.LinkedComputer): ui.LinkedComputer {
  return { ...computer, lastSeenMs: 0n };
}

function privateKey(key: string): boolean {
  return ["GetPullRequest", "ListThreadPullRequests", "GetThreadPanel"].some((prefix) => named(key, prefix));
}
