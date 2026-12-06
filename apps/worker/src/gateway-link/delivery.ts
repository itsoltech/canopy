import type { MessageInitShape } from "@bufbuild/protobuf";
import type { EventAck, HelloSchema, ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import { Journal } from "../journal/index.ts";
import { JournalWindow } from "./journal-window.ts";
import type { GatewayLink } from "./link.ts";

/**
 * Journal <-> gateway delivery (docs/protocol.md, "Dostarczanie transkryptu").
 * At-least-once: events stay in the journal until acked after the gateway's commit;
 * the gateway deduplicates by event_id, so resending is always safe.
 */

/** Hello fields that describe the journal: its id and the threads with unacked events. */
export const journalHello = Effect.fn("delivery.journalHello")(function* () {
  const journal = yield* Journal;
  const cursors = yield* journal.cursors();

  return {
    journalId: journal.journalId,
    threads: cursors.map((c) => ({ threadId: c.threadId, lastSeq: c.lastSeq })),
  } satisfies Pick<MessageInitShape<typeof HelloSchema>, "journalId" | "threads">;
});

const active = new WeakMap<Journal["Service"], JournalWindow>();

export function journalWindow(
  journal: Journal["Service"],
  link: GatewayLink,
  before?: (event: ThreadEvent) => void | Promise<void>,
  canSend?: (event: ThreadEvent) => boolean,
  now?: () => number,
) {
  const previous = active.get(journal);

  if (previous?.link === link) return previous;
  void previous?.close()?.catch(() => {});
  const window = new JournalWindow(journal, link, before, canSend, now);
  active.set(journal, window);

  return window;
}

export function closeJournalWindow(window: JournalWindow) {
  if (active.get(window.journal) === window) active.delete(window.journal);

  return window.close();
}

/** Send the portion admitted by current credits. Subsequent ACKs continue the same session. */
export const resendPending = Effect.fn("delivery.resendPending")(function* (
  link: GatewayLink,
  before?: (event: ThreadEvent) => void | Promise<void>,
  canSend?: (event: ThreadEvent) => boolean,
) {
  const window = journalWindow(yield* Journal, link, before, canSend);

  return yield* Effect.promise(() => window.fill());
});

export const applyAck = Effect.fn("delivery.applyAck")(function* (ack: EventAck, buffered?: readonly EventAck[]) {
  const journal = yield* Journal;
  const window = active.get(journal);

  if (!buffered?.length) {
    const removed = yield* journal.ack(ack.threadId, ack.ackSeq);
    window?.ack(ack);

    return removed;
  }

  const confirmed = new Map([[ack.threadId, ack.ackSeq]]);

  for (const next of buffered) {
    const previous = confirmed.get(next.threadId);

    if (previous === undefined || next.ackSeq > previous) confirmed.set(next.threadId, next.ackSeq);
  }

  const removed = yield* journal.ackBatch(confirmed);

  for (const [threadId, ackSeq] of confirmed) window?.ack({ threadId, ackSeq });

  return removed;
});
