import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { isSqlite, textSet } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { create } from "@bufbuild/protobuf";
import { InteractionKind, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";
import { GatewayStore } from "./store.ts";
import type { ItemRow } from "./thread-snapshot.ts";
import { decodeTimelineItem } from "./timeline-item.ts";

/** Imported rows and changes older than journal retention can lack an entity revision.
 * In that case the owner's clock detects updates even after another full retention window. */
function sqliteRevision(sql: SqlClient.SqlClient, kind: string, key: Statement.Fragment) {
  return sql`coalesce((SELECT max(c.revision) FROM computer_thread_changes c
    WHERE c.owner_user_id=t.owner_user_id AND c.thread_id=t.id AND c.entity_kind IN ('interaction_requests','thread_items')
      AND c.entity_kind=${kind} AND c.entity_id=${key}), -coalesce(clock.revision,0))`;
}

/** Check the owner and the pending rows in the same snapshot as their approval details. */
export function threadRequestSnapshot(owner: string, thread: string, previous?: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* withReadSnapshot(
      sql,
      Effect.gen(function* () {
        if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;

        // Polling also sees commits on another gateway. Touch only the pending index
        // and related item keys until a row changes.
        const [state] = yield* sql<{ revision: string }>`SELECT coalesce(string_agg(
            CASE WHEN q.id IS NOT NULL THEN ${
              isSqlite(sql)
                ? sql`q.id || ':' || coalesce(clock.epoch,'') || ':' || ${sqliteRevision(sql, "interaction_requests", sql`q.id`)} || ':' ||
                CASE WHEN i.item_id IS NULL THEN '' ELSE ${sqliteRevision(sql, "thread_items", sql`i.item_id`)} END`
                : sql`q.id::text || ':' || q.xmin::text || ':' || coalesce(i.xmin::text,'')`
            } END,
            ',' ORDER BY q.id),'') AS revision
          FROM threads t ${isSqlite(sql) ? sql`LEFT JOIN computer_thread_clock clock ON clock.owner_user_id=t.owner_user_id` : sql``}
          LEFT JOIN interaction_requests q ON q.thread_id=t.id AND q.status='pending'
          LEFT JOIN thread_items i ON q.kind='permission' AND i.thread_id=q.thread_id AND i.item_id=q.item_id
            AND i.type IN ('command_execution','file_change')
          WHERE t.id=${thread} AND t.owner_user_id=${owner} AND t.deleted_at IS NULL GROUP BY t.id`;

        if (!state) return yield* Effect.fail(new ConnectError("Thread not found", Code.NotFound));

        if (state.revision === previous) return undefined;
        const store = yield* GatewayStore;
        const interactions = yield* store.pendingInteractions(thread);

        const related = interactions.flatMap((q) =>
          q.kind === InteractionKind.PERMISSION && q.itemId ? [q.itemId] : [],
        );

        const items = related.length
          ? yield* sql<ItemRow>`SELECT thread_id,item_id,turn_id,CAST(first_seq AS TEXT) AS first_seq,CAST(last_seq AS TEXT) AS last_seq,false AS inherited,NULL AS completed_at,
                CASE WHEN type='command_execution' THEN ${
                  isSqlite(sql)
                    ? sql`json_set(json_remove(content,'$.command_execution'),'$.commandExecution',
                  json_remove(coalesce(content->'commandExecution',content->'command_execution','{}'),'$.output','$.outputBlob','$.output_blob'))`
                    : sql`jsonb_set(content - 'command_execution','{commandExecution}',
                  coalesce(content->'commandExecution',content->'command_execution','{}'::jsonb)
                  - ARRAY['output','outputBlob','output_blob'])`
                } ELSE content END AS content
              FROM thread_items WHERE thread_id=${thread} AND item_id IN (${textSet(sql, related)})
                AND type IN ('command_execution','file_change') ORDER BY thread_items.first_seq,item_id`.pipe(
              Effect.map(jsonRows(sql, "content")),
            )
          : [];

        return {
          revision: state.revision,
          related: new Set(related),
          snapshot: create(ui.ThreadSnapshotSchema, {
            interactions,
            items: items.map((row) => decodeTimelineItem({ ...row, inherited: false })),
          }),
        };
      }),
    );
  }).pipe(queryFamily("thread.read"));
}
