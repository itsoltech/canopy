import type { ui } from "@canopy/contracts";
import { ThreadWarmer } from "@canopy/client-state/thread-warmer";
import { threadCacheCurrent } from "@canopy/client-state/thread-warm-set";
import { isWorking } from "@canopy/domain/thread-activity";
import { compareThreadOrder } from "@canopy/domain/thread-order";
import type { PersistentThreadCache } from "../storage/thread-cache";
import type { MobileThreadView } from "../storage/thread-view";
import type { OverviewThreads } from "./overview-thread-store";

export const listLimits = { recent: 4, count: 6, intervalMs: 10_000, retryMs: 30_000 };
const readingLimits = { quietMs: 5000, intervalMs: 30_000 };

function eligible(thread: ui.Thread) {
  return (
    !thread.deletedAt &&
    !thread.archivedAt &&
    thread.status !== "archived" &&
    !thread.snoozed &&
    !thread.spawnedByAgent &&
    !thread.parentThreadId &&
    !isWorking(thread)
  );
}

/** Keep only the two most recent other conversations. Never rebuild or sort the sidebar here. */
function* recentPeers(threads: readonly ui.Thread[], open: string) {
  const peers: ui.Thread[] = [];
  let started = performance.now();

  for (const [position, thread] of threads.entries()) {
    if (position % 64 === 0 && performance.now() - started >= 2) {
      yield;
      started = performance.now();
    }

    if (thread.id === open || !eligible(thread)) continue;
    const index = peers.findIndex((other) => compareThreadOrder(thread, other, "activity") < 0);

    if (index >= 0) peers.splice(index, 0, thread);
    else if (peers.length < 2) peers.push(thread);

    if (peers.length > 2) peers.pop();
  }

  return peers.map((thread) => thread.id);
}

type Idle = (task: () => void) => () => void;

function whenIdle(idle: Idle, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();

    const cancel = idle(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    });

    function stop() {
      cancel();
      resolve();
    }

    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Buffered frames must not apply several batches in a single turn of the JS event loop. */
async function* applyWhenIdle(stream: AsyncIterable<ui.ThreadUpdate>, idle: Idle, signal: AbortSignal) {
  for await (const update of stream) {
    await whenIdle(idle, signal);

    if (signal.aborted) return;
    yield update;
  }
}

/** One pairing, one queue. The active reader grants permission only after its own watch is current. */
export class MobileThreadWarmer {
  readonly #queue: ThreadWarmer;
  #open = "";
  #allowed = false;
  #reader: { id: string; view: MobileThreadView; touching: boolean } | undefined;
  #head: ui.ThreadSyncCursor | undefined;
  #peers = "";
  #timer: ReturnType<typeof setTimeout> | undefined;
  #cancelIdle: (() => void) | undefined;
  #nextSelection = 0;
  #dirty = false;
  #threads: OverviewThreads | undefined;
  #select?: (ids: string) => void;

  constructor(
    cache: PersistentThreadCache,
    read: ThreadWarmer["read"],
    readonly idle: Idle,
    requested: () => void,
    readonly limits = readingLimits,
  ) {
    const interval = () => (this.#open ? limits.intervalMs : listLimits.intervalMs);
    this.#queue = new ThreadWarmer(
      {
        peek: cache.warming.peek,
        load: async (id, signal) => {
          if (!this.#open) return cache.warming.load(id);
          await whenIdle(idle, signal);
          const row = this.#threads?.latestThread(id);

          if (signal.aborted || !row || !eligible(row)) return null;

          return cache.loadPeer(id, signal, () => whenIdle(idle, signal));
        },
        save: (snapshot, replaced, signal) =>
          this.#open
            ? cache.savePeer(snapshot, replaced, signal, () => whenIdle(idle, signal))
            : cache.warming.save(snapshot, replaced),
      },
      (id, cursor, signal) => {
        const stream = read(id, cursor, signal);

        return this.#open ? applyWhenIdle(stream, idle, signal) : stream;
      },
      {
        ...listLimits,
        get intervalMs() {
          return interval();
        },
        requested,
      },
    );
  }

  get enabled() {
    return this.#queue.enabled;
  }

  head(id: string) {
    return this.#queue.head(id);
  }

  /** Route changes always restore the active head immediately, including while speculation is paused. */
  route(open: string, ids: string[], threads: OverviewThreads | undefined, select: (ids: string) => void) {
    // A one-row list and its open thread can share the exact same heads subscription.
    if (this.#open !== open) this.#head = this.#queue.head(open);
    this.#open = open;
    this.#select = select;
    this.#threads = threads;
    this.#peers = "";
    this.#nextSelection = 0;
    this.#dirty = Boolean(threads);
    this.#queue.activate(open);
    this.#queue.select(ids);
    select(open || [...ids].sort().join(","));
    this.#sync();

    if (!threads) return;
    let previous = threads.snapshot();

    const unsubscribe = threads.subscribe(() => {
      if (previous === threads.snapshot()) return;
      previous = threads.snapshot();
      this.#dirty = true;
      this.#scheduleSelection();
    });

    return () => {
      unsubscribe();
      this.#cancelSelection();
      this.#queue.enable(false);
      // The list can load checkpoints deferred under the smaller in-conversation budget.
      this.#queue.select([]);
    };
  }

  allow(allowed: boolean) {
    this.#allowed = allowed;
    this.#sync();
  }

  reading(id: string, view: MobileThreadView) {
    const reader = { id, view, touching: false };
    this.#reader = reader;
    this.#sync();

    return () => {
      if (this.#reader !== reader) return;
      this.#reader = undefined;
      this.#sync();
    };
  }

  heads(heads: readonly ui.ThreadSyncCursor[]) {
    if (this.#open) {
      this.#head = heads.find((head) => head.threadId === this.#open);
      this.#sync();
    }

    this.#queue.heads(heads);
  }

  touchStart = () => {
    if (!this.#reader) return;
    this.#reader.touching = true;
    this.#sync();
  };

  touchEnd = () => {
    if (!this.#reader) return;
    this.#reader.touching = false;
    this.#sync();
  };

  yieldToNavigation = () => {
    this.#queue.yieldToNavigation(this.#open ? this.limits.quietMs : 500);
    this.#cancelSelection();
    this.#scheduleSelection();
  };

  close() {
    this.#allowed = false;
    this.#cancelSelection();
    this.#queue.close();
  }

  #sync() {
    const enabled =
      this.#allowed &&
      (!this.#open ||
        (this.#reader?.id === this.#open &&
          !this.#reader.touching &&
          threadCacheCurrent(this.#reader.view.snapshot, this.#head)));

    if (enabled === this.enabled) return;

    if (!enabled) this.#cancelSelection();

    if (enabled && this.#open) this.#queue.yieldToNavigation(this.limits.quietMs);
    this.#queue.enable(enabled);
    this.#scheduleSelection();
  }

  #cancelSelection() {
    clearTimeout(this.#timer);
    this.#timer = undefined;

    if (this.#cancelIdle) {
      this.#dirty = true;
      this.#cancelIdle();
    }

    this.#cancelIdle = undefined;
  }

  #scheduleSelection() {
    if (!this.#dirty || !this.enabled || this.#timer || this.#cancelIdle) return;
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        const threads = this.#threads;

        if (!threads || !this.#open) return;
        const scan = recentPeers(threads.snapshot(), this.#open);
        this.#dirty = false;

        const step = () => {
          if (!this.enabled || this.#threads !== threads) return;
          const result = scan.next();

          if (!result.done) {
            this.#cancelIdle = this.idle(step);

            return;
          }

          this.#cancelIdle = undefined;
          this.#nextSelection = Date.now() + this.limits.intervalMs;
          this.#scheduleSelection();
          const peers = result.value;
          const priority = peers.join(",");

          if (this.#peers === priority) return;
          this.#peers = priority;
          this.#queue.select(peers);
          this.#select?.([this.#open, ...peers.sort()].join(","));
        };

        this.#cancelIdle = this.idle(step);
      },
      Math.max(this.limits.quietMs, this.#nextSelection - Date.now()),
    );
  }
}
