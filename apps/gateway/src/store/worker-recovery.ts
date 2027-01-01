import { databaseNow, isSqlite } from "./storage-sql.ts";
import { WORKER_OOM_CONTINUATION, WORKER_UPDATE_CONTINUATION } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

/** Provisional end recorded from Hello.running_turns, before replay of the worker journal. */
export const WORKER_RESTARTED = "worker restarted";

type RecoveryReason = "worker_oom" | "worker_update";

/** Checked both when queueing a continuation and when claiming its start. */
function recoverableSource(
  sql: SqlClient.SqlClient,
  threadId: string,
  turnId: string,
  recoveryId: string,
  reason: RecoveryReason,
) {
  return sql`SELECT u.* FROM turns u JOIN threads t ON t.id = u.thread_id
    WHERE u.thread_id = ${threadId} AND u.id = ${turnId}
      AND u.trigger = 'user' AND u.status = 'interrupted' AND u.interrupt_source = ${reason === "worker_update" ? "user" : "system"}
      AND u.rewind_id IS NULL AND ${isSqlite(sql) ? sql`json_type(u.input,'$.shellCommand') IS NULL` : sql`NOT (u.input ? 'shellCommand')`}
      AND u.provider=t.provider AND u.provider_profile_id=coalesce(nullif(t.provider_profile_id,''),'native')
      AND u.provider_session_id = t.provider_thread_id AND t.provider_thread_id <> ''
      AND t.runtime = 'worker' AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
      AND t.rewind_pending_id IS NULL AND t.preparation_fingerprint IS NULL
      AND coalesce(t.settings->>'branchNote', '') = ''
      AND u.permission_mode = coalesce(nullif(t.settings->>'permissionMode',''), 'ASK')
      AND (u.goal_id IS NULL OR EXISTS (SELECT 1 FROM goals g WHERE g.id = u.goal_id AND g.status = 'active'))
      AND (SELECT count(*) FROM worker_commands c WHERE c.turn_id = u.id AND c.kind = 'interruptTurn')
          = ${reason === "worker_update" ? 1 : 0}
      AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id AND c.kind = 'unloadThread'
        AND (c.status IN ('pending','delivered') OR c.created_at >= u.started_at))
      AND NOT EXISTS (SELECT 1 FROM turns q WHERE q.thread_id = t.id AND q.id <> ${recoveryId}
        AND (q.status IN ('queued','running') OR q.ordinal > u.ordinal))
      AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.thread_id = t.id AND
        (s.status IN ('pending','accepted','dropped') OR (s.turn_id = u.id AND
          s.status = 'delivered' AND (s.agent_call_id IS NOT NULL OR s.bot_call_id IS NOT NULL OR s.linked_call_id IS NOT NULL))))
      AND NOT EXISTS (SELECT 1 FROM agent_bus_calls c WHERE c.target_turn_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM bot_thread_watches w WHERE w.target_thread_id = t.id AND w.target_turn_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM computer_agent_calls c WHERE c.owner_user_id = t.owner_user_id
        AND c.direction = 'incoming' AND c.target_kind = 'thread' AND c.target_id = t.id AND c.target_turn_id = u.id)`;
}

export function queueWorkerRecovery(
  sql: SqlClient.SqlClient,
  threadId: string,
  turnId: string,
  reason: RecoveryReason,
) {
  const text = reason === "worker_update" ? WORKER_UPDATE_CONTINUATION : WORKER_OOM_CONTINUATION;

  const conflict =
    reason === "worker_update"
      ? sql`ON CONFLICT (resumes_turn_id) WHERE trigger = 'recovery' AND resume_reason = 'worker_update' DO NOTHING`
      : sql`ON CONFLICT (resumes_turn_id) WHERE trigger = 'recovery' AND resume_reason = 'worker_oom' DO NOTHING`;

  const id = Bun.randomUUIDv7();

  return sql<{ id: string }>`INSERT INTO turns (id, thread_id, ordinal, trigger, resumes_turn_id, resume_reason,
      input, model, effort, service_tier, permission_mode, thread_permission_mode, goal_id)
    SELECT ${id}, u.thread_id, u.ordinal + 1, 'recovery', u.id, ${reason},
      ${JSON.stringify({ text })}, u.model, u.effort,
      u.service_tier, u.permission_mode, u.thread_permission_mode, u.goal_id
    FROM (${recoverableSource(sql, threadId, turnId, id, reason)}) u WHERE TRUE
    ${conflict} RETURNING id`;
}

/** The original input, session, owner permissions or goal may have been superseded while the gateway was down. */
export function cancelStaleWorkerRecovery(
  threadId: string,
  sourceId: string,
  recoveryId: string,
  reason: RecoveryReason,
) {
  return SqlClient.SqlClient.use((sql) =>
    sql`UPDATE turns AS r SET status = 'cancelled', completed_at = ${databaseNow(sql)}
      WHERE r.id = ${recoveryId} AND r.status = 'queued' AND NOT EXISTS (
        SELECT 1 FROM (${recoverableSource(sql, threadId, sourceId, recoveryId, reason)}) u
        WHERE u.permission_mode = r.permission_mode AND u.provider_session_id = r.provider_session_id
          AND u.goal_id IS NOT DISTINCT FROM r.goal_id) RETURNING id`.pipe(Effect.map((rows) => rows.length > 0)),
  );
}
