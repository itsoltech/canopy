import { forkChain } from "../computers/range-seed.ts";
import { turnVisible } from "./thread-history-sql.ts";
import { isSqlite } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

export type ThreadHistoryQuery = { bounded?: boolean; beforeItemId?: string } & Pick<
  ui.WatchThreadRequest,
  "pageSize" | "beforeTurnId" | "targetItemId" | "historyVersion" | "fromTurnId"
>;

/** Select complete turns before decoding timeline content. The chain and page share the snapshot's MVCC read. */
export function threadWindow(sql: SqlClient.SqlClient, thread: string, version: string, query?: ThreadHistoryQuery) {
  return Effect.gen(function* () {
    if (!query?.pageSize) return undefined;
    const moved = yield* sql`SELECT thread_id FROM computer_moved_threads WHERE thread_id=${thread}`;

    if (moved.length) return undefined;

    const reset = !!query.historyVersion && query.historyVersion !== version;

    const target =
      !reset && query.targetItemId
        ? (yield* sql<{
            turn_id: string;
          }>`SELECT v.turn_id FROM (${forkChain(sql, thread)}) c JOIN thread_items v ON v.thread_id=c.thread_id
          WHERE v.item_id=${query.targetItemId} AND (c.upto_seq IS NULL OR v.first_seq<=c.upto_seq)
          AND ${turnVisible(sql, sql`v.turn_id`, sql`c.upto_seq`)} ORDER BY c.level DESC,v.first_seq LIMIT 1`)[0]
        : undefined;

    // Locate anchors by primary key, then page by the fork depth and ordinal. Only the
    // requested window crosses the SQL boundary, even for a thread with years of turns.
    const page = (yield* sql<{ ids: string[]; before: string | null; has_more: boolean; missing: boolean }>`
      WITH chain AS MATERIALIZED (${forkChain(sql, thread)}), eligible AS NOT MATERIALIZED (
        SELECT u.id,-c.level AS depth,u.ordinal FROM chain c
        JOIN turns u ON u.thread_id=c.thread_id WHERE u.status<>'queued'
          AND (c.upto_seq IS NULL OR u.last_seq<=c.upto_seq)
          AND ${turnVisible(sql, sql`u.id`, sql`c.upto_seq`)}
      ), bounds AS (
        SELECT b.depth AS end_depth,b.ordinal AS end_ordinal,
          coalesce(t.depth,f.depth) AS start_depth,coalesce(t.ordinal,f.ordinal) AS start_ordinal,
          (${!reset && !!query.beforeTurnId} AND b.id IS NULL) OR
            (${!!query.fromTurnId} AND f.id IS NULL) AS missing
        FROM (SELECT 1) seed
        LEFT JOIN eligible b ON b.id=${reset ? null : query.beforeTurnId || null}
        LEFT JOIN eligible f ON f.id=${reset ? null : query.fromTurnId || null}
        LEFT JOIN eligible t ON t.id=${target?.turn_id ?? null}
      ), page AS MATERIALIZED (
        SELECT e.* FROM eligible e CROSS JOIN bounds b WHERE
          (b.end_depth IS NULL OR (e.depth,e.ordinal)<(b.end_depth,b.end_ordinal)) AND
          (b.start_depth IS NULL OR (e.depth,e.ordinal)>=(b.start_depth,b.start_ordinal))
        ORDER BY e.depth DESC,e.ordinal DESC
        LIMIT (SELECT CASE WHEN start_depth IS NULL THEN CAST(${Math.min(query.pageSize, 100)} AS INTEGER) ELSE CAST(${isSqlite(sql) ? -1 : null} AS INTEGER) END FROM bounds)
      ), first_turn AS (SELECT * FROM page ORDER BY depth,ordinal LIMIT 1)
      SELECT ${isSqlite(sql) ? sql`(SELECT json_group_array(id ORDER BY depth,ordinal) FROM page)` : sql`ARRAY(SELECT id FROM page ORDER BY depth,ordinal)`} AS ids,
        (SELECT id FROM first_turn) AS before,
        EXISTS(SELECT 1 FROM eligible e,first_turn f WHERE (e.depth,e.ordinal)<(f.depth,f.ordinal)) AS has_more,
        (SELECT missing FROM bounds) AS missing`.pipe(Effect.map(jsonRows(sql, "ids"))))[0]!;

    const queued = yield* sql<{ id: string }>`SELECT id FROM turns WHERE thread_id=${thread} AND status='queued'`;

    return {
      ids: [...page.ids, ...queued.map((turn) => turn.id)],
      before: page.before ?? "",
      hasMore: Boolean(page.has_more),
      reset: reset || Boolean(page.missing),
    };
  });
}
