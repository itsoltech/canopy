import type { EventAck, ThreadEvent } from "@canopy/contracts";
import { EVENT_CREDIT, THREAD_EVENT_CREDIT } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import type { Journal } from "../journal/index.ts";
import { writeWorkerFrame, type GatewayLink } from "./link.ts";

const MiB = 1024 * 1024;
const MAX_EVENTS = EVENT_CREDIT.events;
const MAX_BYTES = EVENT_CREDIT.bytes;
const THREAD_EVENTS = THREAD_EVENT_CREDIT.events;
const THREAD_BYTES = THREAD_EVENT_CREDIT.bytes;
const STALL_MS = 30_000;

class ThreadWindow {
  sent = 0n;
  bytes = 0;
  lastProgress = 0;
  parked = false;
  readonly flight = new Map<bigint, number>();
  readonly barriers = new Map<() => void, bigint>();
  advance(seq: bigint) {
    if (seq > this.sent) this.sent = seq;

    for (const [resolve, through] of this.barriers)
      if (through <= this.sent) {
        this.barriers.delete(resolve);
        resolve();
      }
  }

  constructor(
    public through: bigint,
    readonly replay: bigint,
  ) {}
}

/** The journal holds the payloads. A link owns only its current page and the sizes of outstanding frames. */
export class JournalWindow {
  readonly #threads = new Map<string, ThreadWindow>();
  readonly #ready = new Set<string>();
  readonly #waiting = new Set<string>();
  #count = 0;
  #bytes = 0;
  #pump: Promise<number> | undefined;
  #closed = false;
  #writing: ThreadWindow | undefined;
  constructor(
    readonly journal: Journal["Service"],
    readonly link: GatewayLink,
    readonly before?: (event: ThreadEvent) => void | Promise<void>,
    readonly canSend?: (event: ThreadEvent) => boolean,
    readonly now = () => performance.now(),
  ) {
    if (link.welcome.isolatedEventIngest) Effect.runSync(journal.resumeDelivery());
    const persisted = new Map(link.welcome.persisted.map((c) => [c.threadId, c.lastSeq]));

    for (const { threadId, lastSeq } of Effect.runSync(journal.reconcileDelivery(persisted))) {
      if (link.heldThreads?.has(threadId)) continue;
      this.#threads.set(threadId, new ThreadWindow(lastSeq, lastSeq));
      this.#ready.add(threadId);
    }
  }

  publish(event: ThreadEvent) {
    if (this.#closed || this.link.heldThreads?.has(event.threadId)) return;
    const lane = this.#threads.get(event.threadId) ?? new ThreadWindow(0n, 0n);

    if (event.journalSeq > lane.through) lane.through = event.journalSeq;
    this.#threads.set(event.threadId, lane);

    if (lane.parked) return;
    this.#ready.add(event.threadId);
    this.#schedule();
  }

  /**
   * Wait for this thread's current published prefix to reach the link. Used by dependent tool calls,
   * interactions and interrupt replies. Closing the window releases all waiters. Aborting releases just this waiter.
   */
  afterPublished(threadId: string, signal?: AbortSignal): Promise<boolean> | undefined {
    const lane = this.#threads.get(threadId);

    if (!lane || lane.sent >= lane.through || this.#closed) return;

    if (signal?.aborted) return Promise.resolve(false);

    return new Promise((resolve) => {
      const abort = () => {
        lane.barriers.delete(published);
        resolve(false);
      };

      const published = () => {
        signal?.removeEventListener("abort", abort);
        resolve(true);
      };

      lane.barriers.set(published, lane.through);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  hasUnsent(threadId: string) {
    return Effect.runSync(this.journal.hasUnsent(threadId, this.#threads.get(threadId)?.sent ?? 0n));
  }

  /** Gateways keep unknown-thread events unacknowledged. Their parked prefix stays in the worker journal. */
  releaseStalled() {
    if (this.#closed || (!this.#ready.size && !this.#waiting.size)) return;
    const cutoff = this.now() - STALL_MS;
    let released = false;

    for (const [id, lane] of this.#threads) {
      if (this.#writing === lane || !lane.flight.size || lane.lastProgress > cutoff) continue;
      this.#count -= lane.flight.size;
      this.#bytes -= lane.bytes;
      lane.flight.clear();
      lane.bytes = 0;
      lane.parked = true;
      this.#ready.delete(id);
      this.#waiting.delete(id);
      released = true;
    }

    if (released) this.#resumeWaiting();
  }

  #resumeWaiting() {
    for (const id of this.#waiting) this.#ready.add(id);
    this.#waiting.clear();
    this.#schedule();
  }

  ack({ threadId, ackSeq }: Pick<EventAck, "threadId" | "ackSeq">) {
    const lane = this.#threads.get(threadId);

    if (!lane || this.#closed) return;

    if (lane.parked) {
      if (ackSeq < lane.sent) return;
      lane.parked = false;

      if (lane.sent < lane.through) this.#ready.add(threadId);
    }

    for (const [seq, bytes] of lane.flight) {
      if (seq > ackSeq) break;
      lane.flight.delete(seq);
      lane.bytes -= bytes;
      this.#bytes -= bytes;
      this.#count--;
      lane.lastProgress = this.now();
    }

    lane.advance(ackSeq);

    if (this.#writing !== lane && lane.sent >= lane.through && !lane.flight.size && !lane.barriers.size)
      this.#threads.delete(threadId);
    this.#resumeWaiting();
  }

  #schedule() {
    if (this.#pump) return;
    void this.fill().catch(() => this.link.close());
  }

  fill() {
    // Defer entry until the promise has been installed, including an empty initial snapshot.
    return (this.#pump ??= Promise.resolve().then(() => this.#drain()));
  }

  async #drain() {
    let count = 0;

    try {
      while (!this.#closed && this.#count < MAX_EVENTS && this.#bytes < MAX_BYTES) {
        const first = this.#ready.values().next();

        if (first.done) break;
        const id = first.value;
        this.#ready.delete(id);
        const lane = this.#threads.get(id);

        if (!lane || lane.parked || lane.sent >= lane.through) continue;
        this.#writing = lane;
        count += await this.#page(id, lane);
        this.#writing = undefined;
      }

      return count;
    } finally {
      this.#writing = undefined;
      this.#pump = undefined;
    }
  }

  async #page(id: string, lane: ThreadWindow) {
    const items = Math.min(64, MAX_EVENTS - this.#count, THREAD_EVENTS - lane.flight.size);
    const bytes = Math.min(MAX_BYTES - this.#bytes, THREAD_BYTES - lane.bytes);

    if (!items || !bytes) {
      this.#waiting.add(id);

      return 0;
    }

    const page = Effect.runSync(this.journal.deliveryPage(id, lane.sent, lane.through, items, Math.min(MiB, bytes)));
    let sent = 0;

    for (const row of page) {
      if (this.#closed || lane.parked) return sent;

      if (row.event.journalSeq <= lane.sent) continue;

      // Markdown image import releases held events through publish(). Its own tool call
      // can depend only on the prefix preceding the hold.
      if (this.canSend?.(row.event) === false) {
        lane.through = lane.sent;

        for (const resolve of lane.barriers.keys()) resolve();
        lane.barriers.clear();

        return sent;
      }

      // A single large event owns the whole per-thread byte allowance, leaving other threads room.
      const cost = Math.min(row.bytes, THREAD_BYTES);

      if (lane.bytes + cost > THREAD_BYTES || this.#bytes + cost > MAX_BYTES) {
        this.#waiting.add(id);

        return sent;
      }

      await this.before?.(row.event);

      if (this.#closed || lane.parked) return sent;

      // Record credit before yielding to the transport: an immediate ACK must see the reservation.
      if (!lane.flight.size) lane.lastProgress = this.now();
      lane.flight.set(row.event.journalSeq, cost);
      lane.bytes += cost;
      this.#bytes += cost;
      this.#count++;
      await writeWorkerFrame(
        this.link,
        { case: "threadEvent", value: row.event },
        { replay: row.event.journalSeq <= lane.replay, eventBytes: row.bytes },
      );
      lane.advance(row.event.journalSeq);
      sent++;
    }

    // A previous connection may have committed the last row while its ACK was still being delivered.
    if (!page.length) lane.advance(lane.through);

    if (!lane.flight.size && lane.sent >= lane.through && this.#threads.get(id) === lane) this.#threads.delete(id);

    if (sent && lane.sent < lane.through) this.#ready.add(id);

    // Let socket I/O and heartbeat timers run even on a fast local transport.
    if (sent === 64) await Bun.sleep(0);

    return sent;
  }

  close() {
    this.#closed = true;

    for (const lane of this.#threads.values()) for (const resolve of lane.barriers.keys()) resolve();
    this.#threads.clear();
    this.#ready.clear();
    this.#waiting.clear();

    return this.#pump;
  }
}
