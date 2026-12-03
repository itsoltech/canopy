import type { ThreadEvent, EventAck } from "@canopy/contracts";
import { Effect } from "effect";
import type { Journal } from "../journal/index.ts";
import { writeWorkerFrame, type GatewayLink } from "./link.ts";

class ThreadDelivery {
  sent = 0n;
  readonly barriers = new Map<() => void, bigint>();

  constructor(
    public through: bigint,
    readonly replay: bigint,
  ) {}

  advance(seq: bigint) {
    this.sent = seq;

    for (const [resolve, through] of this.barriers)
      if (through <= seq) {
        this.barriers.delete(resolve);
        resolve();
      }
  }
}

/** Live and reconnect sends share one writer. The session can read replies while the writer waits for capacity. */
export class JournalWindow {
  readonly #threads = new Map<string, ThreadDelivery>();
  readonly #ready = new Set<string>();
  #pump: Promise<number> | undefined;
  #closed = false;
  constructor(
    readonly journal: Journal["Service"],
    readonly link: GatewayLink,
    readonly before?: (event: ThreadEvent) => void | Promise<void>,
    readonly canSend?: (event: ThreadEvent) => boolean,
  ) {
    if (link.welcome.isolatedEventIngest) Effect.runSync(journal.resumeDelivery());
    const persisted = new Map(link.welcome.persisted.map((c) => [c.threadId, c.lastSeq]));

    for (const { threadId, lastSeq } of Effect.runSync(journal.reconcileDelivery(persisted))) {
      if (link.heldThreads?.has(threadId)) continue;
      this.#threads.set(threadId, new ThreadDelivery(lastSeq, lastSeq));
      this.#ready.add(threadId);
    }
  }

  publish(event: ThreadEvent) {
    if (this.#closed || this.link.heldThreads?.has(event.threadId)) return;
    const lane = this.#threads.get(event.threadId) ?? new ThreadDelivery(0n, 0n);

    if (event.journalSeq > lane.through) lane.through = event.journalSeq;
    this.#threads.set(event.threadId, lane);
    this.#ready.add(event.threadId);
    void this.fill().catch(() => this.link.close());
  }

  afterPublished(threadId: string): Promise<void> | undefined {
    const lane = this.#threads.get(threadId);

    if (!lane || lane.sent >= lane.through || this.#closed) return;

    return new Promise((resolve) => lane.barriers.set(resolve, lane.through));
  }

  hasUnsent(threadId: string) {
    return Effect.runSync(this.journal.hasUnsent(threadId, this.#threads.get(threadId)?.sent ?? 0n));
  }

  ack({ threadId, ackSeq }: EventAck) {
    const lane = this.#threads.get(threadId);

    if (lane && lane.through <= ackSeq && !lane.barriers.size) this.#threads.delete(threadId);
  }

  fill() {
    return (this.#pump ??= Promise.resolve().then(() => this.#drain()));
  }

  async #drain() {
    let count = 0;

    try {
      while (!this.#closed) {
        const first = this.#ready.values().next();

        if (first.done) break;
        const thread = first.value;
        const lane = this.#threads.get(thread);

        if (!lane || lane.sent >= lane.through) {
          this.#ready.delete(thread);
          continue;
        }

        const event = Effect.runSync(this.journal.nextDelivery(thread, lane.sent, lane.through));

        if (!event || this.canSend?.(event) === false) {
          if (!event) lane.advance(lane.through);
          else lane.through = lane.sent;

          for (const resolve of lane.barriers.keys()) resolve();
          lane.barriers.clear();
          this.#ready.delete(thread);
          continue;
        }

        await this.before?.(event);

        if (this.#closed) break;
        await writeWorkerFrame(
          this.link,
          { case: "threadEvent", value: event },
          { replay: event.journalSeq <= lane.replay },
        );
        lane.advance(event.journalSeq);
        count++;

        if (lane.sent >= lane.through) this.#ready.delete(thread);
      }

      return count;
    } finally {
      this.#pump = undefined;
    }
  }

  close() {
    this.#closed = true;

    for (const lane of this.#threads.values()) for (const resolve of lane.barriers.keys()) resolve();
    this.#threads.clear();
    this.#ready.clear();

    return this.#pump;
  }
}
