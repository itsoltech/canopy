import { databaseNow, isSqlite, textSet, uuidSet } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isUuid } from "../store/agent-bus-queries.ts";
import { botMemoryAccess } from "./memory.ts";
import type { BotTurn } from "./types.ts";

/**
 * Only the scheduler assigns the wakeup key with the stored positive hop. That receipt survives a
 * harness retry moving the input message. Every ancestor consumes one hop and belongs to the same bot.
 */
export function priorWakeupTurns(turn: BotTurn) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ turn_id: string }>`WITH RECURSIVE lineage(turn_id, source_turn_id, hops) AS (
    SELECT ${isSqlite(sql) ? sql`NULL, ${turn.id}` : sql`CAST(NULL AS uuid), CAST(${turn.id} AS uuid)`}, CAST(${turn.hops} AS INTEGER) + 1
    UNION ALL
    SELECT t.id, c.turn_id, t.hops
    FROM lineage l
    JOIN bot_turns t ON t.id=l.source_turn_id AND t.bot_id=${turn.bot_id} AND t.hops=l.hops-1
    JOIN bot_wakeups w ON w.id=${
      isSqlite(sql)
        ? sql`substr(t.client_request_id,8)`
        : sql`CASE
      WHEN starts_with(t.client_request_id,'wakeup:') AND pg_input_is_valid(substr(t.client_request_id,8),'uuid')
      THEN CAST(substr(t.client_request_id,8) AS uuid) END`
    }
      AND t.client_request_id='wakeup:' || CAST(w.id AS TEXT)
      AND w.bot_id=t.bot_id AND w.hops=t.hops AND w.hops>0 AND w.delivered
    JOIN bot_tool_calls c ON c.id=w.id AND c.tool->>'source'='platform' AND c.tool->>'name'='schedule_wakeup'
    WHERE t.conversation_id IS NULL AND t.routine_id IS NULL AND t.handoff_configuration IS NULL
      AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
  ) SELECT turn_id FROM lineage WHERE turn_id<>${turn.id}`,
  );
}

/**
 * The private turns a parked continuation continues, newest first: each `parked:` request names a parked card of
 * this bot, whose turn asked it. Only private, verified edges are followed.
 */
export function parkedOrigins(turn: BotTurn) {
  return SqlClient.SqlClient.use(
    (sql) => sql<BotTurn>`WITH RECURSIVE chain(id, depth) AS (
    SELECT ${isSqlite(sql) ? sql`${turn.id}` : sql`CAST(${turn.id} AS uuid)`}, 0
    UNION ALL
    SELECT a.turn_id, c.depth + 1 FROM chain c
    JOIN bot_turns t ON t.id = c.id
    JOIN bot_approvals a ON t.client_request_id = 'parked:' || a.id AND a.parked AND a.bot_id = ${turn.bot_id}
    JOIN bot_turns src ON src.id = a.turn_id AND src.bot_id = a.bot_id AND src.conversation_id IS NULL
      AND src.routine_id IS NULL AND src.reply_to_bot_id IS NULL
    WHERE c.depth < 16
  ) SELECT t.* FROM chain c JOIN bot_turns t ON t.id = c.id WHERE c.depth > 0 ORDER BY c.depth`,
  );
}

export const botMemoryAccessOf = (owner: string, turn: BotTurn) =>
  SqlClient.SqlClient.use((sql) => botMemoryAccess(sql, owner, turn));

const exists = Effect.map((rows: readonly unknown[]) => rows.length > 0);

/** The local thread belongs to one of these memory audiences (the owner's unrestricted threads for none). */
export function threadInAudience(owner: string, id: string, audiences: readonly string[]) {
  return SqlClient.SqlClient.use(
    (sql) =>
      sql`SELECT id FROM threads WHERE id=${id} AND owner_user_id=${owner}
      AND deleted_at IS NULL AND moved_to IS NULL AND memory_audience IN (${textSet(sql, audiences.length ? audiences : [""])})`,
  ).pipe(exists);
}

/** A thread an owner-wide bot turn sends to, with the owner's approval of this call for a restricted thread. */
export function botMessageTarget(owner: string, turn: BotTurn, callId: string, id: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ id: string; title: string; restricted: boolean; approved: boolean }>`
      SELECT t.id, t.title, t.memory_audience<>'' AS restricted,
        EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=${callId} AND a.bot_id=${turn.bot_id}
          AND a.turn_id=${turn.id} AND a.restricted_thread_id=t.id AND a.kind='approval' AND a.status='approved'
          AND a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL) AS approved
      FROM threads t WHERE t.id=${id} AND t.owner_user_id=${owner}
        AND t.deleted_at IS NULL AND t.moved_to IS NULL AND (t.memory_audience='' OR t.archived_at IS NULL)`,
  ).pipe(Effect.map((rows) => rows[0]));
}

/** Scope a callback to its durable receipt, source conversation or routine, lease and pending request. */
export function deliveredQuestionRequest(owner: string, turn: BotTurn, threadId?: string) {
  const [prefix, callId, requestId] = turn.client_request_id.split(":");

  if (prefix !== "thread-question" || !callId || !isUuid(callId) || !requestId || !isUuid(requestId))
    return Effect.succeed(undefined);

  return SqlClient.SqlClient.use(
    (sql) => sql<{ thread_id: string; request_id: string }>`
    SELECT q.thread_id, d.request_id FROM bot_thread_question_deliveries d
    JOIN bot_thread_watches w ON w.call_id=d.call_id
    JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns origin ON origin.id=c.turn_id AND origin.bot_id=w.bot_id
    JOIN threads th ON th.id=w.target_thread_id AND th.owner_user_id=${owner}
    JOIN interaction_requests q ON q.id=d.request_id AND q.thread_id=th.id AND q.status='pending'
    JOIN bot_turns t ON t.bot_id=w.bot_id
    LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='input'
    WHERE d.call_id=${callId} AND d.request_id=${requestId}
      AND t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
      AND ${threadId === undefined ? sql`TRUE` : sql`th.id=${threadId}`}
      AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL
      AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
      AND t.client_request_id=('thread-question:' || d.call_id || ':' || d.request_id)
      AND t.hops=w.hops AND t.routine_id IS NOT DISTINCT FROM origin.routine_id
      AND t.conversation_id IS NOT DISTINCT FROM origin.conversation_id
      AND t.slack_context_epoch IS NOT DISTINCT FROM origin.slack_context_epoch
      AND ${
        turn.conversation_id
          ? sql`t.conversation_id=${turn.conversation_id} AND q.kind='permission'
        AND EXISTS (SELECT 1 FROM turns u WHERE u.id=q.turn_id AND u.id=w.target_turn_id
          AND u.thread_id=th.id AND u.trigger='bot' AND u.bot_call_id=w.call_id)`
          : sql`t.conversation_id IS NULL`
      }
      AND (t.routine_id IS NOT NULL OR (m.sender_id=CAST(th.id AS TEXT) AND m.kind='event'))`,
  ).pipe(Effect.map((rows) => rows[0]));
}

export const isTriggerRoutine = (routineId: string) =>
  SqlClient.SqlClient.use((sql) => sql`SELECT 1 FROM bot_routines WHERE id=${routineId} AND kind='trigger'`).pipe(
    exists,
  );

/** The thread, request or schedule a trigger run names, if it may use it. */
function triggerTargetRows(sql: SqlClient.SqlClient, owner: string, key: string, ref: string) {
  switch (key) {
    case "request_id":
      return sql`SELECT 1 FROM interaction_requests i JOIN threads t ON t.id=i.thread_id WHERE i.id=${ref}
        AND t.owner_user_id=${owner} AND t.memory_audience NOT LIKE 'conversation:%'`;
    case "schedule_id":
      return sql`SELECT 1 FROM schedules s WHERE s.id=${ref} AND ${triggerSchedule(sql, owner)}`;
    default:
      return sql`SELECT 1 FROM threads WHERE id=${ref} AND owner_user_id=${owner}
        AND memory_audience NOT LIKE 'conversation:%'`;
  }
}

/** A schedule `s` of the owner that neither it nor its thread works for an external conversation. */
const triggerSchedule = (sql: SqlClient.SqlClient, owner: string) =>
  sql`EXISTS (SELECT 1 FROM projects p WHERE p.id=s.project_id AND p.owner_user_id=${owner})
    AND s.memory_audience NOT LIKE 'conversation:%' AND (s.thread_id IS NULL OR EXISTS (SELECT 1 FROM threads t
      WHERE t.id=s.thread_id AND t.memory_audience NOT LIKE 'conversation:%'))`;

/** Whether an event trigger run may use the thread, request or schedule it names. */
export const triggerTarget = (owner: string, key: string, ref: string) =>
  SqlClient.SqlClient.use((sql) => triggerTargetRows(sql, owner, key, ref)).pipe(exists);

const idSet = Effect.map((rows: readonly { id: string }[]) => new Set(rows.map((row) => row.id)));

/** Of these schedules, the ones an event trigger run may list. */
export function triggerListableScheduleIds(owner: string, ids: readonly string[]) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ id: string }>`SELECT s.id FROM schedules s WHERE s.id IN (${uuidSet(sql, ids.filter(isUuid))})
        AND ${triggerSchedule(sql, owner)}`,
  ).pipe(idSet);
}

/** Of these local threads, the ones an event trigger run may list. */
export function triggerListableThreadIds(owner: string, ids: readonly string[]) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ id: string }>`SELECT id FROM threads WHERE id IN (${uuidSet(sql, ids.filter(isUuid))})
        AND owner_user_id=${owner} AND memory_audience NOT LIKE 'conversation:%'`,
  ).pipe(idSet);
}
