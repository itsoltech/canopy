import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { forkChain } from "./range-seed.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite, textSet, uuidSet } from "./storage-sql.ts";
import { turnVisible } from "./thread-history-sql.ts";
import type { ItemRow } from "./thread-snapshot.ts";

export function snapshotItems(
  sql: SqlClient.SqlClient,
  thread: string,
  ids: readonly string[] | undefined,
  turnIds: readonly string[] | undefined,
  ownOnly: boolean,
  bounded: boolean,
) {
  return Effect.gen(function* () {
    if (ids?.length === 0) return [];

    const source = ownOnly
      ? sql`(SELECT ${isSqlite(sql) ? sql`${thread}` : sql`${thread}::uuid`} AS thread_id,0 AS level,CAST(NULL AS BIGINT) AS upto_seq)`
      : sql`(${forkChain(sql, thread)})`;

    // On SQLite the fork chain must drive selected (thread_id, item_id) lookups.
    // Reordering this join can scan every installation item while holding the replication writer.
    const join = ids && isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

    const from = sql`FROM ${source} c ${join} thread_items v ON v.thread_id=c.thread_id
      LEFT JOIN thread_events e ON v.type='agent_message' AND v.status='completed' AND e.thread_id=v.thread_id AND e.seq=v.last_seq
      WHERE (c.upto_seq IS NULL OR v.first_seq<=c.upto_seq) AND ${turnVisible(sql, sql`v.turn_id`, sql`c.upto_seq`)}
      ${ids ? sql`AND v.item_id IN (${textSet(sql, ids)})` : sql``}
      ${turnIds ? sql`AND (v.turn_id IS NULL OR v.type='background_task' OR v.turn_id IN (${uuidSet(sql, turnIds)}))` : sql``}`;

    const columns = sql`v.thread_id,v.item_id,v.turn_id,CAST(v.first_seq AS TEXT) AS first_seq,CAST(v.last_seq AS TEXT) AS last_seq,
      c.level>0 AS inherited,e.occurred_at AS completed_at`;

    const order = sql`ORDER BY c.level DESC,v.first_seq`;

    if (!bounded)
      return yield* sql<ItemRow>`SELECT ${columns},v.content ${from} ${order}`.pipe(
        Effect.map(jsonRows(sql, "content")),
      );

    if (!isSqlite(sql))
      return yield* sql<ItemRow>`WITH items AS MATERIALIZED (
      SELECT ${columns},c.level,v.first_seq AS position,thread_replication_item_preview(${thread},v.content) AS doc ${from})
      SELECT *,doc->'value' AS content,doc->>'sha256' AS content_sha,doc->>'size' AS content_size
      FROM items ORDER BY level DESC,position`;

    const bytes = sql`CAST(canopy_pg_jsonb_text(v.content) AS BLOB)`;
    // Group only IDs and hashes. Keep full JSON out of the sorter and pack each missing hash once.
    yield* sql`WITH oversized AS MATERIALIZED (
        SELECT v.rowid AS id,config_content_hash(v.content) AS sha256 ${from} AND length(${bytes})>24576
      ), packed AS MATERIALIZED (
        SELECT i.id,i.sha256,CASE WHEN b.sha256 IS NULL THEN canopy_pack(${bytes}) END AS encoded
        FROM (SELECT min(id) AS id,sha256 FROM oversized GROUP BY sha256) i
        CROSS JOIN thread_items v ON v.rowid=i.id
        LEFT JOIN thread_replication_content b ON b.thread_id=${thread} AND b.sha256=i.sha256
      ) INSERT INTO thread_replication_content(thread_id,sha256,data,original_bytes,last_referenced_at)
      SELECT ${thread.toLowerCase()},p.sha256,coalesce(p.encoded,${bytes}),
        CASE WHEN p.encoded IS NOT NULL THEN length(${bytes}) END,${databaseNow(sql)}
      FROM packed p CROSS JOIN thread_items v ON v.rowid=p.id WHERE true
      ON CONFLICT(thread_id,sha256) DO UPDATE SET last_referenced_at=excluded.last_referenced_at`;

    return yield* sql<ItemRow>`WITH items AS MATERIALIZED (SELECT ${columns},v.content AS raw,
      length(${bytes}) AS bytes,c.level,v.first_seq AS position ${from})
      SELECT thread_id,item_id,turn_id,first_seq,last_seq,inherited,completed_at,
        CASE WHEN bytes>24576 THEN canopy_replication_json_preview(raw) ELSE raw END AS content,
        CASE WHEN bytes>24576 THEN config_content_hash(raw) END AS content_sha,
        CASE WHEN bytes>24576 THEN CAST(bytes AS TEXT) END AS content_size
      FROM items ORDER BY level DESC,position`.pipe(Effect.map(jsonRows(sql, "content")));
  }).pipe(Effect.map((rows) => rows.map((row) => ({ ...row, inherited: Boolean(row.inherited) }))));
}
