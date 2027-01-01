import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { queryFamily } from "../diagnostics/query-context.ts";
import { isSqlite } from "./storage-sql.ts";
import type { ItemRow } from "./thread-snapshot.ts";
import { decodeTimelineItem } from "./timeline-item.ts";

const pageSize = 16;

/** Read the thread's own active items, without following fork history or materializing full logs. */
export function runningTaskPage(owner: string, thread: string, after: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const preview = isSqlite(sql)
      ? sql`CASE WHEN length(CAST(i.content AS BLOB))>24576 THEN canopy_replication_json_preview(i.content) ELSE i.content END`
      : sql`CASE WHEN octet_length(i.content::text)>24576 THEN thread_replication_json_preview(i.content) ELSE i.content END`;

    const rows = yield* sql<ItemRow>`
      SELECT i.thread_id,i.item_id,i.turn_id,CAST(i.first_seq AS TEXT) AS first_seq,CAST(i.last_seq AS TEXT) AS last_seq,
             false AS inherited,NULL AS completed_at,${preview} AS content
      FROM thread_items i JOIN threads t ON t.id=i.thread_id
      WHERE i.thread_id=${thread} AND t.owner_user_id=${owner} AND t.deleted_at IS NULL
        AND i.type='background_task' AND i.status='in_progress' AND i.item_id>${after}
      ORDER BY i.item_id LIMIT ${pageSize + 1}`.pipe(Effect.map(jsonRows(sql, "content")));

    const items = rows.slice(0, pageSize).map((row) => {
      const entry = decodeTimelineItem({ ...row, inherited: false });

      // A preview can shorten long JSON strings. Stop always addresses the original database key.
      if (entry.item) entry.item.itemId = row.item_id;

      return entry;
    });

    return {
      items,
      next: rows.length > pageSize ? rows[pageSize - 1]!.item_id : "",
    };
  }).pipe(queryFamily("thread.read"));
}
