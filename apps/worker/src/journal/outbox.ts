import type { Database } from "bun:sqlite";
import { fromBinary } from "@bufbuild/protobuf";
import { ThreadEventSchema, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import type { JournalError } from "./journal.ts";

export function journalOutbox(
  db: Database,
  attempt: <A>(name: string, run: () => A) => Effect.Effect<A, JournalError>,
) {
  const remove = db.query("DELETE FROM events WHERE thread_id=? AND journal_seq<=?");

  const removeAcknowledged = db.transaction((cursors: ReadonlyMap<string, bigint>) => {
    let removed = 0;

    for (const [thread, seq] of cursors) removed += remove.run(thread, seq).changes;

    return removed;
  });

  const cursors = db
    .query<{ thread_id: string; last_seq: bigint }, []>(
      "SELECT thread_id, MAX(journal_seq) AS last_seq FROM events GROUP BY thread_id ORDER BY thread_id",
    )
    .safeIntegers(true);

  const after = db.query<{ payload: Uint8Array }, [string, bigint, bigint, number]>(
    "SELECT payload FROM events WHERE thread_id=? AND journal_seq>? AND journal_seq<=? ORDER BY journal_seq LIMIT ?",
  );

  const unsent = db.query("SELECT 1 FROM events WHERE thread_id=? AND journal_seq>? LIMIT 1");

  const snapshot = () => cursors.all().map((row) => ({ threadId: row.thread_id, lastSeq: row.last_seq }));

  const reconcile = db.transaction((persisted: ReadonlyMap<string, bigint>) => {
    for (const [thread, seq] of persisted) remove.run(thread, seq);

    return snapshot();
  });

  function page(thread: string, since: bigint, through: bigint, count: number, bytes: number) {
    const rows: { event: ThreadEvent; bytes: number }[] = [];

    for (const { payload } of after.iterate(thread, since, through, count)) {
      if (rows.length && payload.byteLength > bytes) break;
      rows.push({ event: fromBinary(ThreadEventSchema, payload), bytes: payload.byteLength });
      bytes -= payload.byteLength;

      if (bytes <= 0) break;
    }

    return rows;
  }

  return {
    ack: (thread: string, seq: bigint) => attempt("ack", () => remove.run(thread, seq).changes),
    ackBatch: (confirmed: ReadonlyMap<string, bigint>) => attempt("ack", () => removeAcknowledged(confirmed)),
    cursors: () => attempt("cursors", snapshot),
    reconcileDelivery: (persisted: ReadonlyMap<string, bigint>) =>
      attempt("reconcileDelivery", () => reconcile(persisted)),
    deliveryPage: (thread: string, since: bigint, through: bigint, count: number, bytes: number) =>
      attempt("deliveryPage", () => page(thread, since, through, count, bytes)),
    hasUnsent: (thread: string, sent: bigint) => attempt("hasUnsent", () => !!unsent.get(thread, sent)),
    pending: (persisted: ReadonlyMap<string, bigint>) =>
      attempt("pending", () => {
        const events: ThreadEvent[] = [];

        for (const { threadId, lastSeq } of reconcile(persisted)) {
          for (const { payload } of after.iterate(threadId, 0n, lastSeq, -1))
            events.push(fromBinary(ThreadEventSchema, payload));
        }

        return events;
      }),
  };
}
