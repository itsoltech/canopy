import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { clientWindowKeys } from "../store/client-window-keys.ts";
import { prepareRangeClock } from "./range-clock.ts";
import { compactRangeRecord } from "./range-content.ts";
import { contentHash, leaseRangeRecords, retainCurrentContent } from "./range-leases.ts";
import { projectRange } from "./range-projection.ts";
import type { RangeSourceStore } from "./range-source.ts";
import { appendClientWindow } from "./range-window-records.ts";

/** Renew the hashes a cached checkpoint issued, if the checkpoint still matches the thread's clock. */
export function renewWindowLeases(store: RangeSourceStore, snapshot: ui.ThreadSnapshot, cursor: ui.ThreadSyncCursor) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const clock = yield* prepareRangeClock(sql, store, cursor.threadId);

        if (clock.epoch !== cursor.epoch || BigInt(clock.head_seq) !== cursor.appliedSeq) return false;

        const records = snapshot.items.map((item) =>
          create(ui.ThreadSyncRecordSchema, {
            value: { case: "item", value: item },
          }),
        );

        const leased = yield* leaseRangeRecords(
          sql,
          cursor.threadId,
          cursor.epoch,
          cursor.appliedSeq,
          cursor.appliedSeq,
          records,
          crypto.randomUUID(),
          "snapshot",
        );

        const expected = new Set(
          snapshot.items.flatMap((item) => {
            const record = create(ui.ThreadSyncRecordSchema, { value: { case: "item", value: item } });
            const hash = contentHash(record);

            return hash ? [hash] : [];
          }),
        ).size;

        return leased === expected;
      }),
    );
  });
}

/** A fresh client window with its sequence checkpoint, leased in one transaction. */
export function clientWindowSnapshot(store: RangeSourceStore, input: ui.WatchThreadRequest) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const clock = yield* prepareRangeClock(sql, store, input.threadId);

        const reset = !!input.historyVersion && input.historyVersion !== clock.epoch;

        const request = reset
          ? create(ui.WatchThreadRequestSchema, { ...input, beforeItemId: "", beforeTurnId: "" })
          : input;

        const page = yield* clientWindowKeys(sql, input.threadId, request);
        const projected = yield* projectRange(input.threadId, page.keys);

        const snapshot = create(ui.ThreadSnapshotSchema, {
          syncCursor: { threadId: input.threadId, epoch: clock.epoch, appliedSeq: BigInt(clock.head_seq) },
          cursor: `range:${clock.epoch}:${clock.head_seq}`,
          historyVersion: clock.epoch,
          historyReset: reset,
          historyBeforeTurnId: page.beforeTurn,
          historyBeforeItemId: page.beforeItem,
          historyHasMore: page.turnsMore,
          historyItemsHasMore: page.itemsMore,
        });

        // Header first; history is added newest-first and published in timeline order.
        const ordered = projected.sort((a, b) => Number(b.value.case === "thread") - Number(a.value.case === "thread"));

        const records: ui.ThreadSyncRecord[] = [];
        const sizes = new Map<ui.ThreadSyncRecord, number>();

        for (const record of ordered) {
          const compact = compactRangeRecord(record);

          if (compact.content)
            yield* sql`INSERT INTO thread_replication_content(thread_id,sha256,data)
      VALUES(${input.threadId},${compact.content.sha256},${compact.content.data}) ON CONFLICT DO NOTHING`;
          records.push(compact.record);
          sizes.set(compact.record, compact.data.length);
        }

        appendClientWindow(snapshot, records, page.turnIds, sizes);
        yield* retainCurrentContent(sql, input.threadId, records);
        yield* leaseRangeRecords(
          sql,
          input.threadId,
          clock.epoch,
          BigInt(clock.head_seq),
          BigInt(clock.head_seq),
          records,
          crypto.randomUUID(),
          "snapshot",
        );
        snapshot.lastSeq = snapshot.thread?.lastSeq ?? 0n;
        yield* sql`UPDATE thread_replication_clock SET checkpoint_seq=head_seq WHERE thread_id=${input.threadId}`;

        return snapshot;
      }),
    );
  });
}
