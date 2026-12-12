import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { messageTimestamp } from "../sql-values.ts";
import { Invalid, NotFound } from "./errors.ts";

function replySource(sql: SqlClient.SqlClient) {
  return sql`i.type='agent_message' AND i.status='completed' AND i.parent_item_id IS NULL
    AND coalesce(i.content->'agentMessage'->>'phase','') IN ('','final_answer')
    AND length(trim(i.content->'agentMessage'->>'text',char(9,10,13,32)))>0
    AND u.rewind_id IS NULL AND u.withdrawn IS NULL`;
}

function owned(sql: SqlClient.SqlClient, owner: string) {
  return sql`t.owner_user_id=${owner} AND t.deleted_at IS NULL AND t.purged_at IS NULL AND t.moved_to IS NULL`;
}

interface SavedRow {
  id: string;
  saved_at: string;
  thread_id: string;
  turn_id: string;
  item_id: string;
  title: string;
  archived_at: string | null;
  preview: string;
  newer: number;
  writable: number;
}

/** One read snapshot. Never persist excerpts or pull whole long messages into the list. */
export function listSavedReplies(owner: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql<SavedRow>`WITH replies AS NOT MATERIALIZED (
        SELECT i.thread_id, i.item_id, i.turn_id, i.content, i.first_seq
        FROM thread_items i JOIN turns u ON u.id=i.turn_id AND u.thread_id=i.thread_id WHERE ${replySource(sql)}
      )
      SELECT s.id,s.saved_at,s.thread_id,s.item_id,i.turn_id,t.title,t.archived_at,
      substr(i.content->'agentMessage'->>'text',1,240) AS preview,
      (t.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM worktrees w WHERE w.id=t.worktree_id AND w.removed_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM thread_imports ti WHERE ti.thread_id=t.id AND ti.mode='history')) AS writable,
      EXISTS(SELECT 1 FROM replies later WHERE later.thread_id=s.thread_id AND later.first_seq>i.first_seq) AS newer
      FROM saved_replies s JOIN threads t ON t.id=s.thread_id
      JOIN replies i ON i.thread_id=s.thread_id AND i.item_id=s.item_id
      WHERE s.owner_user_id=${owner} AND ${owned(sql, owner)}
      ORDER BY s.saved_at DESC,s.rowid DESC`.pipe(
      Effect.map((rows) =>
        create(ui.ListSavedRepliesResponseSchema, {
          replies: rows.map((row) => ({
            id: row.id,
            threadId: row.thread_id,
            turnId: row.turn_id,
            itemId: row.item_id,
            threadTitle: row.title,
            preview: row.preview.replace(/\s+/g, " ").trim(),
            archived: !!row.archived_at,
            canRequestChanges: !!row.writable,
            hasNewerReply: !!row.newer,
            savedAt: messageTimestamp(row.saved_at),
          })),
        }),
      ),
    ),
  );
}

export function setSavedReply(owner: string, request: ui.SetSavedReplyRequest) {
  const { threadId, turnId, itemId, saved, id } = request;

  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (!threadId || !turnId || !itemId || (!saved && !id))
          return yield* Effect.fail(new Invalid("Select a saved reply and try again."));

        if (!saved) {
          const removed = yield* sql`DELETE FROM saved_replies
          WHERE owner_user_id=${owner} AND thread_id=${threadId} AND item_id=${itemId} AND id=${id}
            AND EXISTS (SELECT 1 FROM thread_items WHERE thread_id=${threadId} AND item_id=${itemId} AND turn_id=${turnId})
          RETURNING id`;

          return removed.length > 0;
        }

        const [source] = yield* sql`SELECT i.item_id FROM threads t
        JOIN thread_items i ON i.thread_id=t.id JOIN turns u ON u.id=i.turn_id AND u.thread_id=i.thread_id
        WHERE t.id=${threadId} AND i.item_id=${itemId} AND i.turn_id=${turnId}
          AND ${owned(sql, owner)} AND ${replySource(sql)}`;

        if (!source) return yield* Effect.fail(new NotFound("Reply unavailable. Reopen the thread and try again."));

        const added = yield* sql`INSERT INTO saved_replies(owner_user_id,thread_id,item_id)
        VALUES(${owner},${threadId},${itemId}) ON CONFLICT(thread_id,item_id) DO NOTHING RETURNING id`;

        return added.length > 0;
      }),
    ),
  );
}
