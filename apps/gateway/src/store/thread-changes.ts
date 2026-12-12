import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { noticePreview, safeFailureDetail } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { canonicalTime, jsonRows, messageTimestamp } from "../sql-values.ts";
import type { NoticeInteractionColumns } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";
import { interactionNoticeText } from "./thread-notice.ts";
import { withSqlTransaction } from "./transaction.ts";

const limit = 500;

interface ChangeRow {
  id: string;
  thread_id: string;
  title: string;
  project_id: string;
  project_name: string;
  archived: number;
  kind: string;
  status: string;
  changed_at: string;
  total: number;
  interaction: NoticeInteractionColumns | null;
  message: string | null;
  failure: string | null;
  goal_error: string | null;
}

function change(row: ChangeRow) {
  const preview = row.interaction
    ? interactionNoticeText(row.interaction)
    : row.failure
      ? safeFailureDetail(row.failure)
      : row.message;

  return create(ui.ThreadChangeSchema, {
    id: row.id,
    threadId: row.thread_id,
    threadTitle: row.title,
    projectId: row.project_id,
    projectName: row.project_name,
    archived: Boolean(row.archived),
    kind: row.kind,
    status: row.status,
    changedAt: messageTimestamp(row.changed_at),
    count: row.total,
    preview: noticePreview(preview?.slice(0, 2000) ?? "", 240),
    goalError: row.goal_error ? noticePreview(safeFailureDetail(row.goal_error)) : "",
  });
}

// Read the projections written with the events. A fork has no rows for inherited turns.
// Rank only IDs and times before fetching any text, including the last completed reply.
function readChanges(sql: SqlClient.SqlClient, owner: string, since: string, through: string) {
  return sql<ChangeRow>`
    WITH visible AS MATERIALIZED (
      SELECT t.id, t.project_id, t.title, t.archived_at, t.status, t.updated_at,
             p.name AS project_name
      FROM threads t JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
      WHERE t.owner_user_id=${owner} AND p.archived_at IS NULL
        AND t.deleted_at IS NULL AND t.moved_to IS NULL
    ), activity AS (
      SELECT u.id, u.thread_id, u.status, coalesce(u.completed_at,u.started_at) AS changed_at,
        row_number() OVER (PARTITION BY u.thread_id ORDER BY u.ordinal DESC) AS position,
        count(*) OVER (PARTITION BY u.thread_id) AS total,
        max(u.ordinal) FILTER (WHERE u.status='failed') OVER (PARTITION BY u.thread_id) AS last_failure,
        max(u.ordinal) FILTER (WHERE u.status<>'running') OVER (PARTITION BY u.thread_id) AS last_result
      FROM visible t JOIN turns u ON u.thread_id=t.id
      WHERE max(u.queued_at,coalesce(u.started_at,u.queued_at),coalesce(u.completed_at,u.queued_at)) >= ${since}
        AND u.rewind_id IS NULL AND u.withdrawn IS NULL
        AND u.status IN ('completed','interrupted','failed','running')
        AND coalesce(u.completed_at,u.started_at) >= ${since}
        AND coalesce(u.completed_at,u.started_at) < ${through}
        AND (u.status<>'running' OR EXISTS (
          SELECT 1 FROM turns prev WHERE prev.thread_id=u.thread_id AND prev.ordinal<u.ordinal
          AND prev.rewind_id IS NULL AND prev.status IN ('completed','failed','interrupted')))
    ), changes AS (
      SELECT thread_id, id, 'turn' AS kind,
        CASE WHEN status='running' AND last_failure=last_result THEN 'failed_resumed'
             WHEN status='running' THEN 'resumed'
             WHEN status='completed' AND last_failure IS NOT NULL THEN 'failed_recovered'
             ELSE status END AS status,
        changed_at, total, last_result
      FROM activity WHERE position=1
      UNION ALL
      SELECT i.thread_id, i.id, CASE WHEN i.kind='permission' THEN 'permission' ELSE 'question' END,
        i.status, coalesce(i.answered_at,i.created_at), 1, NULL
      FROM interaction_requests i JOIN visible t ON t.id=i.thread_id
      WHERE i.routed_to='human' AND coalesce(i.answered_at,i.created_at) >= ${since}
        AND coalesce(i.answered_at,i.created_at) < ${through}
        AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.id=i.turn_id AND u.rewind_id IS NOT NULL)
      UNION ALL
      SELECT g.thread_id, g.id, 'goal', g.status, coalesce(g.error_at,g.finished_at,g.updated_at), 1, NULL
      FROM goals g JOIN visible t ON t.id=g.thread_id
      WHERE coalesce(g.error_at,g.finished_at,g.updated_at) >= ${since}
        AND coalesce(g.error_at,g.finished_at,g.updated_at) < ${through}
      UNION ALL
      SELECT t.id, t.id, 'thread', 'failed', t.updated_at, 1, NULL FROM visible t
      WHERE t.status='failed' AND t.updated_at >= ${since} AND t.updated_at < ${through}
        AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id)
    ), recent AS MATERIALIZED (
      SELECT * FROM changes ORDER BY changed_at DESC, kind, id LIMIT ${limit + 1}
    )
    SELECT r.*, v.project_id, v.project_name, v.title, v.archived_at IS NOT NULL AS archived,
      CASE WHEN i.id IS NOT NULL THEN json_object('kind',i.kind,'tool',i.tool_name,'request',
        CASE WHEN length(i.request)<=32768 THEN json(i.request) END) END AS interaction,
      CASE WHEN r.kind='goal' THEN substr(g.objective,1,2000)
        WHEN u.status='completed' THEN (
          SELECT substr(m.content->'agentMessage'->>'text',1,2000) FROM thread_items m
          WHERE m.thread_id=r.thread_id AND m.turn_id=u.id AND m.type='agent_message'
            AND m.status='completed' AND m.parent_item_id IS NULL
            AND coalesce(m.content->'agentMessage'->>'phase','')<>'commentary'
          ORDER BY m.first_seq DESC LIMIT 1)
      END AS message,
      substr(CASE WHEN r.kind='thread' THEN t.status_detail
        WHEN u.status='failed' THEN u.error WHEN u.status='interrupted' THEN u.interrupt_reason END,1,2000) AS failure,
      substr(g.error,1,2000) AS goal_error
    FROM recent r JOIN visible v ON v.id=r.thread_id
    LEFT JOIN threads t ON r.kind='thread' AND t.id=r.thread_id
    LEFT JOIN turns u ON r.kind='turn' AND u.thread_id=r.thread_id AND u.ordinal=r.last_result
    LEFT JOIN interaction_requests i ON r.kind IN ('question','permission') AND i.id=r.id
    LEFT JOIN goals g ON r.kind='goal' AND g.id=r.id
    ORDER BY r.changed_at DESC, r.kind, r.id`;
}

/** Acquire the SQLite writer reservation before sampling the clock so a late commit
 * cannot fall behind the next review. Events in the boundary millisecond wait for it. */
export function threadChanges(owner: string, since: Date) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      if (!isSqlite(sql))
        return yield* Effect.fail(new ConnectError("Thread changes require SQLite.", Code.Unimplemented));

      const { rows, through } = yield* withSqlTransaction(
        Effect.gen(function* () {
          const through = new Date();
          const rows = yield* readChanges(sql, owner, canonicalTime(since), canonicalTime(through));

          return { rows, through };
        }),
      );

      return create(ui.GetThreadChangesResponseSchema, {
        since: timestampFromDate(since),
        through: timestampFromDate(through),
        changes: jsonRows(sql, "interaction")(rows.slice(0, limit)).map(change),
        truncated: rows.length > limit,
      });
    }),
  );
}
