import type { ui } from "@canopy/contracts";
import { ThreadCache } from "@canopy/domain/thread-cache";
import { RetainedThreads } from "@canopy/client-state/retained-threads";
import { MobileThreadView } from "./thread-view";
import { decodeThreadSnapshot, ThreadSnapshotEncoder } from "./thread-encoding";

export interface CacheFile {
  name: string;
  id: string;
  accessed: number;
  bytes: number;
}

/** App-private files; writes replace atomically, and list never includes partial writes. */
export interface ThreadCacheStorage {
  list(): Promise<CacheFile[]>;
  read(name: string): Promise<Uint8Array>;
  write(id: string, bytes: Uint8Array): Promise<void>;
  touch(name: string, id: string): Promise<void>;
  remove(name: string): Promise<void>;
  clear(): Promise<void>;
}

export const cacheLimits = { count: 16, bytes: 64 * 1024 * 1024, entry: 16 * 1024 * 1024 };
const peerBytes = 128 * 1024;

/** Shared unpair/revocation path; close fences stream callbacks before either deletion awaits I/O. */
export async function clearPairingCache(
  cache: Pick<PersistentThreadCache, "close"> | null,
  forget: () => Promise<void>,
) {
  const results = await Promise.allSettled([cache?.close(), forget()]);

  return results.every((result) => result.status === "fulfilled");
}

function defer(task: () => void) {
  const timer = setTimeout(task, 0);

  return () => clearTimeout(timer);
}

interface Checkpoint {
  latest: ui.ThreadSnapshot;
  done: Promise<void>;
}

/** Pairing lifetime fence plus serialized disk work: a late stream cannot resurrect revoked data. */
export class PersistentThreadCache {
  #encoder = new ThreadSnapshotEncoder();
  #checkpoints = new Map<string, Checkpoint>();
  #deleted = new Set<string>();
  #memory = new ThreadCache({ count: 16, bytes: 24 * 1024 * 1024 });
  #writing: Promise<void> = Promise.resolve();
  #closed = false;
  #saving: { snapshot: ui.ThreadSnapshot; promise: Promise<void>; signal: AbortSignal | undefined } | undefined;
  readonly views: RetainedThreads<MobileThreadView>;
  /** Warming can advance its own window while a reader keeps older pages and their original cursor. */
  readonly warming = {
    peek: (id: string) => this.views.snapshot(id) ?? this.#memory.peek(id),
    load: (id: string) => Promise.resolve(this.views.snapshot(id) ?? this.#load(id)),
    save: (snapshot: ui.ThreadSnapshot, replaced: boolean) => {
      if (this.#closed || this.views.refresh(snapshot, replaced)) return Promise.resolve();

      return this.checkpoint(snapshot);
    },
  };

  /** While reading another thread, never queue a disk load or decode a large paged history.
   * The native file index is already in memory after the foreground load. */
  async loadPeer(id: string, signal: AbortSignal, idle: () => Promise<void>) {
    const snapshot = this.warming.peek(id);

    if (this.#unavailable(id) || signal.aborted || this.#checkpoints.has(id)) return null;

    if (snapshot) return (this.#memory.encodedSize(snapshot) ?? Infinity) <= peerBytes ? snapshot : null;
    const entry = (await this.storage.list()).find((file) => file.id === id);

    if (signal.aborted || this.#unavailable(id) || this.warming.peek(id)) return null;

    if (!entry) return undefined;

    if (entry.bytes > peerBytes) return null;
    const bytes = await this.storage.read(entry.name);
    await idle();

    if (signal.aborted || this.#unavailable(id) || this.warming.peek(id)) return null;
    const loaded = await decodeThreadSnapshot(bytes, () => signal.aborted || this.#unavailable(id));

    if (signal.aborted || this.#unavailable(id) || this.warming.peek(id)) return null;

    if (!loaded?.thread || loaded.thread.id !== id || loaded.thread.deletedAt) return null;
    this.#memory.set(loaded, bytes.byteLength);

    return loaded;
  }

  /** A separate, short-lived encoder leaves the reader's reusable blocks intact. */
  async savePeer(snapshot: ui.ThreadSnapshot, replaced: boolean, signal: AbortSignal, idle: () => Promise<void>) {
    const id = snapshot.thread?.id;

    if (!id || snapshot.thread?.deletedAt) return;
    const before = this.warming.peek(id);

    if (before === snapshot) return;
    const job = new ThreadSnapshotEncoder().encode(snapshot, peerBytes);

    while (true) {
      await idle();

      if (this.#unavailable(id) || signal.aborted || this.#checkpoints.has(id) || this.warming.peek(id) !== before)
        return;
      const step = job.next();

      if (!step.done) continue;

      if (!step.value) return;
      this.views.refresh(snapshot, replaced);

      return this.#write(snapshot, step.value, signal);
    }
  }

  constructor(
    readonly storage: ThreadCacheStorage,
    readonly limits = cacheLimits,
    idle = defer,
  ) {
    this.views = new RetainedThreads({
      count: 12,
      bytes: 12 * 1024 * 1024,
      idle,
      cachedBytes: (snapshot) => this.#memory.encodedSize(snapshot),
      encode: (snapshot) => this.#encoder.immediate(snapshot),
      settled: (snapshot, _bytes, encoded) => void this.#save(snapshot, encoded).catch(() => {}),
    });
  }

  get usage() {
    return this.#memory.usage;
  }

  #unavailable(id: string) {
    return this.#closed || this.#deleted.has(id);
  }

  peek(id: string) {
    return this.#closed ? undefined : (this.views.peek(id)?.snapshot ?? this.#peek(id));
  }

  load(id: string): Promise<ui.ThreadSnapshot | undefined> {
    return Promise.resolve(this.#closed ? undefined : (this.views.peek(id)?.snapshot ?? this.#load(id)));
  }

  open(id: string) {
    if (this.#unavailable(id)) return new MobileThreadView(undefined);

    return this.views.open(id, () => new MobileThreadView(this.#peek(id)));
  }

  #peek(id: string) {
    return this.#closed ? undefined : this.#memory.get(id);
  }

  #load(id: string): Promise<ui.ThreadSnapshot | undefined> {
    this.#saving = undefined;

    return this.#serial(async () => {
      if (this.#unavailable(id)) return undefined;
      const cached = this.#peek(id);

      if (cached) return cached;
      const entries = await this.#trim();
      const entry = entries.find((file) => file.id === id);

      if (!entry) return undefined;

      try {
        const bytes = await this.storage.read(entry.name);
        const snapshot = await decodeThreadSnapshot(bytes, () => this.#unavailable(id));

        if (!snapshot || this.#unavailable(id)) return undefined;

        if (snapshot.thread?.id !== id || snapshot.thread.deletedAt) throw new Error("Invalid cached thread");

        this.#memory.set(snapshot, bytes.byteLength);
        await this.storage.touch(entry.name, id);

        return this.#unavailable(id) ? undefined : snapshot;
      } catch {
        await this.storage.remove(entry.name);

        return undefined;
      }
    });
  }

  /** Let a slow checkpoint finish. Only the newest subsequent revision needs another pass. */
  checkpoint(snapshot: ui.ThreadSnapshot): Promise<void> {
    if (!snapshot.thread || this.#unavailable(snapshot.thread.id)) return Promise.resolve();
    const { id } = snapshot.thread;
    const active = this.#checkpoints.get(id);

    if (active) {
      active.latest = snapshot;

      return active.done;
    }

    if (this.#saving?.snapshot === snapshot && !this.#saving.signal?.aborted) return this.#saving.promise;
    const pending = { latest: snapshot, done: Promise.resolve() };
    this.#checkpoints.set(id, pending);
    pending.done = this.#checkpoint(id, pending);

    return pending.done;
  }

  async #checkpoint(id: string, pending: Checkpoint) {
    try {
      while (this.#checkpoints.get(id) === pending) {
        const snapshot = pending.latest;
        const job = this.#encoder.encode(snapshot);

        while (true) {
          await new Promise<void>((resume) => setTimeout(resume, 1));

          if (this.#checkpoints.get(id) !== pending) return;
          const step = job.next();

          if (step.done) {
            await this.#write(snapshot, step.value);
            break;
          }
        }

        if (pending.latest === snapshot) return;
      }
    } finally {
      if (this.#checkpoints.get(id) === pending) this.#checkpoints.delete(id);
    }
  }

  save(snapshot: ui.ThreadSnapshot): Promise<void> {
    return this.#save(snapshot);
  }

  #save(snapshot: ui.ThreadSnapshot, encoded?: Uint8Array): Promise<void> {
    if (snapshot.thread) this.#checkpoints.delete(snapshot.thread.id);

    return this.#write(snapshot, encoded);
  }

  #write(snapshot: ui.ThreadSnapshot, encoded?: Uint8Array, signal?: AbortSignal): Promise<void> {
    if (!snapshot.thread || this.#unavailable(snapshot.thread.id)) return Promise.resolve();
    const saved = this.#saving;

    // Reducers replace snapshots; periodic saves of the same revision share encoding and disk work.
    if (saved?.snapshot === snapshot && !saved.signal?.aborted && this.#peek(snapshot.thread.id) === snapshot)
      return saved.promise;
    this.#saving = undefined;
    const bytes = encoded ?? this.#encoder.immediate(snapshot);
    this.#memory.set(snapshot, bytes.byteLength);

    const saving = this.#serial(async () => {
      if (this.#closed || signal?.aborted) return;
      const id = snapshot.thread!.id;

      const canWrite =
        !snapshot.thread!.deletedAt && bytes.byteLength <= this.limits.entry && bytes.byteLength <= this.limits.bytes;

      const existing = await this.storage.list();

      if (signal && (signal.aborted || this.#memory.peek(id) !== snapshot)) return;
      const previous = existing.filter((file) => file.id === id);

      if (canWrite) await this.storage.write(id, bytes);

      for (const entry of previous) await this.storage.remove(entry.name);
      await this.#trimEntries(
        existing.filter((file) => file.id !== id),
        canWrite ? bytes.byteLength : 0,
        canWrite ? 1 : 0,
      );
    }).catch((error) => {
      if (this.#saving?.snapshot === snapshot) this.#saving = undefined;
      throw error;
    });

    // Do not retain an oversized snapshot outside the memory budget.
    if (this.#peek(snapshot.thread.id) === snapshot) this.#saving = { snapshot, promise: saving, signal };

    return saving;
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#deleted.clear();
    this.#checkpoints.clear();
    this.#encoder = new ThreadSnapshotEncoder();
    this.views.clear();
    this.#memory.clear();
    this.#saving = undefined;

    return this.#serial(() => this.storage.clear());
  }

  /** Late checkpoints, including saves from a still-mounted reader, cannot restore a deleted transcript. */
  reconcile(thread: ui.Thread) {
    if (this.#closed) return;

    if (!thread.deletedAt) {
      this.#deleted.delete(thread.id);

      return;
    }

    this.#deleted.add(thread.id);

    return this.remove(thread.id);
  }

  remove(id: string): Promise<void> {
    this.#checkpoints.delete(id);
    this.views.forget(id, this.#deleted.has(id));
    this.#memory.delete(id);
    this.#saving = undefined;

    return this.#serial(async () => {
      for (const entry of await this.storage.list()) if (entry.id === id) await this.storage.remove(entry.name);
    });
  }

  async #trim() {
    return this.#trimEntries(await this.storage.list(), 0, 0);
  }

  async #trimEntries(listed: CacheFile[], incomingBytes: number, incomingCount: number) {
    const entries = [...listed].sort((a, b) => b.accessed - a.accessed);
    const kept: CacheFile[] = [];
    let bytes = incomingBytes;

    for (const entry of entries) {
      if (
        entry.bytes > this.limits.entry ||
        kept.length + incomingCount >= this.limits.count ||
        bytes + entry.bytes > this.limits.bytes ||
        kept.some((file) => file.id === entry.id)
      )
        await this.storage.remove(entry.name);
      else {
        kept.push(entry);
        bytes += entry.bytes;
      }
    }

    return kept;
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#writing.then(run, run);
    this.#writing = next.then(
      () => {},
      () => {},
    );

    return next;
  }
}
