import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { callerMode } from "./agent-bus-queries.ts";
import type { ThreadRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";
import { poolWorkerIds } from "./worker-pool-config.ts";

/** Only direct owner input or an unedited self-schedule set during such a turn.
 * UI and bot-authored schedules share a creator column and cannot attest to this origin.
 */
export function agentPoolOrigin(caller: ThreadRow, turnId?: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return false;

    const [turn] = yield* sql<{ id: string }>`
      SELECT u.id FROM turns u
      JOIN project_workspaces w ON w.id=${caller.workspace_id} AND w.worker_id=${caller.worker_id}
        AND w.project_id=${caller.project_id} AND w.root_path=${caller.cwd} AND w.archived_at IS NULL
      JOIN projects p ON p.id=w.project_id AND p.owner_user_id=${caller.owner_user_id} AND p.archived_at IS NULL
      JOIN workers a ON a.id=w.worker_id AND a.owner_user_id=p.owner_user_id
        AND a.archived_at IS NULL AND a.revoked_at IS NULL AND a.id NOT IN (${poolWorkerIds(sql)})
      LEFT JOIN schedules s ON s.id=u.schedule_id AND s.thread_id=u.thread_id
        AND s.project_id=${caller.project_id} AND s.last_edited_by_user_id IS NULL
      LEFT JOIN agent_bus_calls c ON c.id=s.created_by_call_id AND c.source_thread_id=u.thread_id
        AND c.tool IN ('schedule_wakeup','schedule_recurring') AND c.status='completed'
      JOIN turns origin ON origin.thread_id=u.thread_id AND origin.id=CASE u.trigger
        WHEN 'user' THEN u.id WHEN 'schedule' THEN c.source_turn_id END
      WHERE u.thread_id=${caller.id} ${turnId ? sql`AND u.id=${turnId}` : sql``}
        AND u.status='running' AND u.rewind_id IS NULL AND u.interrupt_reason IS NULL
        AND u.linked_call_id IS NULL AND origin.trigger='user' AND origin.author_user_id=${caller.owner_user_id}
        AND origin.permission_mode <> 'READ_ONLY' AND origin.rewind_id IS NULL
        AND origin.linked_call_id IS NULL AND json_type(origin.input,'$.humanAuthored')='true'
        AND NOT EXISTS (SELECT 1 FROM turn_steers steer WHERE steer.turn_id IN (u.id,origin.id)
          AND steer.status IN ('accepted','delivered','pending')
          AND (steer.author_user_id IS DISTINCT FROM ${caller.owner_user_id} OR steer.background_note))`;

    if (!turn) return false;

    return (yield* callerMode(sql, { threadId: caller.id, turnId: turn.id }, caller)) !== "read_only";
  });
}
