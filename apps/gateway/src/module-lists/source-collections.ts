import { serialize } from "node:v8";
import { dedupeAndBoundDiagnostics, type SourceDiagnostic } from "./diagnostics.ts";

export interface SourceCollectionKey {
  readonly owner: string;
  readonly account: string;
  /** Includes audience, access scope, projection version, and upstream parameters. */
  readonly scopeKey: string;
}

export function sourceCollectionKey({ owner, account, scopeKey }: SourceCollectionKey): string {
  return JSON.stringify([owner, account, scopeKey]);
}

export type SourceAccessGeneration = string | number | bigint;

export interface SourceCollection<Row, Coverage> {
  readonly rows: readonly Row[];
  readonly coverage: Readonly<Coverage>;
  readonly diagnostics: readonly SourceDiagnostic[];
  readonly accessGeneration: SourceAccessGeneration;
  /** Time of the last successful acquisition or revalidation of the data. */
  readonly cachedAt: number;
  /** Time the source's access was last verified. */
  readonly verifiedAt: number;
}

interface CollectionEntry<Row, Coverage> {
  readonly owner: string;
  readonly account: string;
  readonly collection: SourceCollection<Row, Coverage>;
  readonly bytes: number;
}

interface OwnerUsage {
  entries: number;
  bytes: number;
}

export interface SourceCollectionCacheOptions {
  readonly now?: () => number;
  readonly freshMs?: number;
  readonly maxStaleMs?: number;
  readonly maxEntriesPerOwner?: number;
  readonly maxEntries?: number;
  readonly maxBytesPerOwner?: number;
  readonly maxBytes?: number;
}

/** Stores only normalized data and coverage. Scope authorization is checked by the caller on each use. */
export class SourceCollectionCache<Row, Coverage> {
  readonly #entries = new Map<string, CollectionEntry<Row, Coverage>>();
  readonly #owners = new Map<string, OwnerUsage>();
  readonly #limits: Required<SourceCollectionCacheOptions>;
  #bytes = 0;

  constructor(options: SourceCollectionCacheOptions = {}) {
    const {
      now = Date.now,
      freshMs = 30_000,
      maxStaleMs = 300_000,
      maxEntriesPerOwner = 128,
      maxEntries = 1_024,
      maxBytesPerOwner = 16 * 1024 * 1024,
      maxBytes = 32 * 1024 * 1024,
    } = options;

    const limits = [freshMs, maxStaleMs, maxEntriesPerOwner, maxEntries, maxBytesPerOwner, maxBytes];

    if (limits.some((limit) => !Number.isSafeInteger(limit) || limit < 0) || freshMs > maxStaleMs)
      throw new RangeError("Invalid source collection cache limits");
    this.#limits = { now, freshMs, maxStaleMs, maxEntriesPerOwner, maxEntries, maxBytesPerOwner, maxBytes };
  }

  get(key: SourceCollectionKey, currentAccessGeneration: SourceAccessGeneration) {
    const id = sourceCollectionKey(key);
    const entry = this.#entries.get(id);

    if (!entry || entry.collection.accessGeneration !== currentAccessGeneration) return undefined;
    const age = this.#limits.now() - entry.collection.cachedAt;

    if (age >= this.#limits.maxStaleMs) {
      this.#remove(id, entry);

      return undefined;
    }

    this.#entries.delete(id);
    this.#entries.set(id, entry);

    return { ...entry.collection, stale: age >= this.#limits.freshMs };
  }

  /** Call after checking the live access generation and refresh signal in the same synchronous turn. */
  set(key: SourceCollectionKey, data: SourceCollection<Row, Coverage>): boolean {
    const id = sourceCollectionKey(key);
    const now = this.#limits.now();
    const { maxEntriesPerOwner, maxEntries, maxBytesPerOwner, maxBytes, maxStaleMs } = this.#limits;
    const { rows, coverage, diagnostics, accessGeneration, cachedAt, verifiedAt } = data;
    const previous = this.#entries.get(id);

    if (!maxEntriesPerOwner || !maxEntries || !Number.isFinite(cachedAt) || !Number.isFinite(verifiedAt)) return false;

    if (cachedAt > now || verifiedAt > now || now - cachedAt >= maxStaleMs) return false;

    if (previous?.collection.accessGeneration === accessGeneration && previous.collection.cachedAt > cachedAt)
      return false;

    const normalized = {
      rows,
      coverage,
      diagnostics: dedupeAndBoundDiagnostics(diagnostics),
      accessGeneration,
      cachedAt,
      verifiedAt,
    };

    const bytes = serialize(normalized).byteLength + Buffer.byteLength(id);

    if (bytes > maxBytesPerOwner || bytes > maxBytes) return false;

    const collection = structuredClone(normalized);

    if (previous) this.#remove(id, previous);

    const entry = { owner: key.owner, account: key.account, bytes, collection };

    if (this.#atCapacity(entry)) {
      for (const [otherId, other] of this.#entries)
        if (now - other.collection.cachedAt >= maxStaleMs) this.#remove(otherId, other);

      this.#makeRoom(entry);
    }

    const usage = this.#owners.get(key.owner) ?? { entries: 0, bytes: 0 };

    usage.entries++;
    usage.bytes += bytes;
    this.#owners.set(key.owner, usage);
    this.#bytes += bytes;
    this.#entries.set(id, entry);

    return true;
  }

  invalidateScope(owner: string, account: string, scopeKey: string): void {
    const id = sourceCollectionKey({ owner, account, scopeKey });
    const entry = this.#entries.get(id);

    if (entry) this.#remove(id, entry);
  }

  invalidateAccount(owner: string, account: string): void {
    for (const [id, entry] of this.#entries)
      if (entry.owner === owner && entry.account === account) this.#remove(id, entry);
  }

  #ownerAtCapacity({ owner, bytes }: CollectionEntry<Row, Coverage>): boolean {
    const usage = this.#owners.get(owner);

    return (
      !!usage &&
      (usage.entries >= this.#limits.maxEntriesPerOwner || usage.bytes + bytes > this.#limits.maxBytesPerOwner)
    );
  }

  #gatewayAtCapacity({ bytes }: CollectionEntry<Row, Coverage>): boolean {
    return this.#entries.size >= this.#limits.maxEntries || this.#bytes + bytes > this.#limits.maxBytes;
  }

  #atCapacity(entry: CollectionEntry<Row, Coverage>): boolean {
    return this.#ownerAtCapacity(entry) || this.#gatewayAtCapacity(entry);
  }

  #makeRoom(incoming: CollectionEntry<Row, Coverage>): void {
    for (const [id, entry] of this.#entries) {
      if (!this.#ownerAtCapacity(incoming)) break;

      if (entry.owner === incoming.owner) this.#remove(id, entry);
    }

    for (const [id, entry] of this.#entries) {
      if (!this.#gatewayAtCapacity(incoming)) break;
      this.#remove(id, entry);
    }
  }

  #remove(id: string, entry: CollectionEntry<Row, Coverage>): void {
    this.#entries.delete(id);
    this.#bytes -= entry.bytes;

    const usage = this.#owners.get(entry.owner);

    if (!usage) return;

    usage.entries--;
    usage.bytes -= entry.bytes;

    if (!usage.entries) this.#owners.delete(entry.owner);
  }
}
