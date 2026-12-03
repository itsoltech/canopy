import { runDatabase } from "../database-runner.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { create, fromBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import type { ThreadHistoryQuery } from "../store/thread-window.ts";
import type { ComputerStore } from "./store.ts";
import { localizeMirrorInstances } from "./mirror-instance-ids.ts";
import { qualify } from "./remote.ts";
import { appendClientWindow } from "./range-window-records.ts";

export { appendRecord } from "./range-record.ts";

type Row = { payload: Uint8Array };

/** Keyset pages over normalized entities. No full-thread protobuf is loaded or rewritten. */
export async function readRangeMirror(
  store: ComputerStore,
  node: string,
  thread: string,
  history?: ThreadHistoryQuery,
) {
  return runDatabase(
    store.runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql.withTransaction(
        Effect.gen(function* () {
          if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;

          return yield* readRangeWindow(sql, store.owner, node, thread, history);
        }),
      );
    }),
  );
}

export function readRangeWindow(
  sql: SqlClient.SqlClient,
  owner: string,
  node: string,
  thread: string,
  history?: ThreadHistoryQuery,
) {
  return Effect.gen(function* () {
    const state = (yield* sql<{ epoch: string; applied: string; head: string }>`
      SELECT visible_epoch AS epoch,CAST(visible_applied_seq AS TEXT) AS applied,CAST(head_seq AS TEXT) AS head
      FROM thread_range_state WHERE owner_user_id=${owner} AND origin_node_id=${node} AND thread_id=${thread}`)[0];

    if (!state) return undefined;
    const scope = sql`owner_user_id=${owner} AND origin_node_id=${node} AND thread_id=${thread} AND epoch=${state.epoch}`;
    const records = (rows: readonly Row[]) => rows.map((row) => fromBinary(ui.ThreadSyncRecordSchema, row.payload));

    const metadata = records(
      yield* sql<Row>`WITH recent AS (SELECT payload,seq,kind FROM thread_range_entities WHERE ${scope} AND kind NOT IN ('turn','item') ORDER BY (kind='thread') DESC,seq DESC LIMIT 256),
    bounded AS (SELECT payload,sum(octet_length(payload)) OVER(ORDER BY (kind='thread') DESC,seq DESC) AS bytes FROM recent)
    SELECT payload FROM bounded WHERE bytes<=131072`,
    );

    const snapshot = create(ui.ThreadSnapshotSchema, {
      cursor: `range:${state.epoch}:${state.applied}`,
      historyVersion: state.epoch,
      syncCursor: { threadId: thread, epoch: state.epoch, appliedSeq: BigInt(state.applied) },
      historyReset: !!history?.historyVersion && history.historyVersion !== state.epoch,
    });

    const before = !snapshot.historyReset ? (history?.beforeTurnId?.split("~")[0] ?? "") : "";
    const limit = Math.min(history?.pageSize || 24, 100);

    const turns = records(
      yield* sql<Row>`SELECT payload FROM thread_range_entities WHERE ${scope} AND kind='turn' AND state<>'queued' AND ordinal<coalesce((SELECT ordinal FROM thread_range_entities
      WHERE ${scope} AND kind='turn' AND turn_id=${before} LIMIT 1),9223372036854775807)
    ORDER BY ordinal DESC,entity_key DESC LIMIT ${limit + 1}`,
    );

    snapshot.historyHasMore = turns.length > limit;

    const queued = records(
      yield* sql<Row>`SELECT payload FROM thread_range_entities WHERE ${scope} AND kind='turn' AND state='queued' ORDER BY ordinal LIMIT 64`,
    );

    const beforeItem = !snapshot.historyReset ? (history?.beforeItemId?.split("~")[0] ?? "") : "";
    const itemLimit = Math.min(128, limit * 6);

    const items = records(
      yield* sql<Row>`WITH eligible AS (SELECT payload,ordinal,entity_key FROM thread_range_entities WHERE ${scope} AND kind='item'), recent AS (
      SELECT e.* FROM eligible e LEFT JOIN (SELECT ordinal,entity_key FROM eligible
      WHERE entity_key IN (${"item:" + beforeItem},${"legacy_item:" + beforeItem}) LIMIT 1) marker ON true
      WHERE (e.ordinal,e.entity_key)<(coalesce(marker.ordinal,9223372036854775807),coalesce(marker.entity_key,''))
      ORDER BY e.ordinal DESC,e.entity_key DESC LIMIT ${itemLimit + 1}), bounded AS (SELECT payload,ordinal,entity_key,
      sum(octet_length(payload)) OVER(ORDER BY ordinal DESC,entity_key DESC) AS bytes FROM recent)
    SELECT payload FROM bounded WHERE bytes<=393216 ORDER BY ordinal DESC,entity_key DESC`,
    );

    const oldestItem = items.slice(0, itemLimit).at(-1);
    snapshot.historyItemsHasMore = oldestItem
      ? Boolean(
          (yield* sql<{ more: boolean }>`SELECT EXISTS(
      SELECT 1 FROM thread_range_entities WHERE ${scope} AND kind='item' AND (ordinal,entity_key)<(${oldestItem.position},${oldestItem.key})) AS more`)[0]!
            .more,
        )
      : false;

    const selectedItems = items.slice(0, itemLimit);
    const supporting = yield* readItemDependencies(sql, scope, selectedItems);

    appendClientWindow(
      snapshot,
      [...metadata, ...turns.slice(0, limit), ...queued, ...selectedItems, ...supporting],
      turns.slice(0, limit).flatMap((record) => (record.value.case === "turn" ? [record.value.value.id] : [])),
    );
    snapshot.historyBeforeTurnId ||= before;
    snapshot.historyBeforeItemId ||= beforeItem;
    snapshot.lastSeq = snapshot.thread?.lastSeq ?? 0n;
    yield* localizeMirrorInstances(sql, owner, node, ui.ThreadSnapshotSchema, [snapshot]);
    qualify(ui.ThreadSnapshotSchema, snapshot, node);

    return { snapshot, cursor: snapshot.cursor };
  });
}

function readItemDependencies(sql: SqlClient.SqlClient, scope: Statement.Fragment, items: ui.ThreadSyncRecord[]) {
  return Effect.gen(function* () {
    const turnIds = items.flatMap((record) =>
      record.value.case === "item" && record.value.value.turnId ? [record.value.value.turnId] : [],
    );

    const steerKeys = items.flatMap((record) => {
      const item = record.value.case === "item" ? record.value.value.item : undefined;

      return item?.content.case === "userMessage" && item.content.value.clientId
        ? [`steer:${item.content.value.clientId}`, `legacy_steer:${item.content.value.clientId}`]
        : [];
    });

    const rows = yield* sql<Row>`SELECT payload FROM thread_range_entities
      WHERE ${scope}
      AND ((kind='turn' AND ${sql.in("turn_id", turnIds)}) OR (kind='steer' AND ${sql.in("entity_key", steerKeys)}))
      ORDER BY ordinal`;

    return rows.map((row) => fromBinary(ui.ThreadSyncRecordSchema, row.payload));
  });
}
