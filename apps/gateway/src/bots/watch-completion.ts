import { timeAfter, isSqlite, databaseNow, rowLock, uuidSet } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { canReportBotTurn } from "./report-origin.ts";
import { WORKER_RESTARTED } from "../store/worker-oom-recovery.ts";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import type { BotTurn } from "./types.ts";

/** Queue keys retain the selected physical route. Under the bot lock, a report or question is visible once per audience. */
export function hasThreadNotice(
  sql: SqlClient.SqlClient,
  botId: string,
  turnId: string,
  source: (BotTurn & { shared: boolean }) | undefined,
  requestId?: string,
) {
  const request = requestId
    ? sql`'thread-question:' || CAST(w.call_id AS TEXT) || ':' || ${requestId}`
    : sql`'thread:' || CAST(w.call_id AS TEXT)`;

  const delivered = requestId
    ? sql`EXISTS(SELECT 1 FROM bot_thread_question_deliveries d WHERE d.call_id=w.call_id AND d.request_id=${requestId})`
    : sql`w.delivered`;

  return sql`SELECT 1 FROM bot_thread_watches w JOIN bot_turns queued
    ON queued.bot_id=w.bot_id AND queued.client_request_id=${request} AND queued.hops=w.hops
    JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
    WHERE w.target_turn_id=${turnId} AND w.bot_id=${botId} AND ${delivered}
      AND (CASE WHEN ${source?.shared ?? false} THEN ${sharedBotTurn(sql)} AND ${resetConversationScope(sql, sql`${source?.conversation_id ?? null}`)}
        ELSE t.conversation_id IS NOT DISTINCT FROM ${source?.conversation_id ?? null}
          AND t.routine_id IS NOT DISTINCT FROM ${source?.routine_id ?? null} END)
    LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));
}

/** An unchanged pending watch needs attention only at its next deadline. */
export function watchNeedsCheck(sql: SqlClient.SqlClient) {
  return sql`(w.continuation_checked_seq IS NULL OR th.last_seq<>w.continuation_checked_seq
    OR w.continuation_check_at<=${databaseNow(sql)} OR th.rewind_pending_id IS NOT NULL
    OR th.archived_at IS NOT NULL OR th.deleted_at IS NOT NULL)`;
}

/** An interaction can add text to the model without producing a steer or a client message ID. */
export function noUnscopedInteractionInput(
  sql: SqlClient.SqlClient,
  thread: Statement.Fragment,
  turn: Statement.Fragment,
) {
  return sql`NOT EXISTS(SELECT 1 FROM interaction_requests q
    WHERE q.thread_id=${thread} AND q.turn_id=${turn}
      AND (q.status='answered' OR coalesce(q.response->>'message','')<>''))`;
}

/** Hello can retire a turn just before the same connection replays its real result. */
function workerReplayPending(sql: SqlClient.SqlClient) {
  return sql`EXISTS(SELECT 1 FROM worker_connections l
    LEFT JOIN worker_journal_cursors j ON j.worker_id=l.worker_id AND j.journal_id=l.bot_journal_id AND j.thread_id=t.thread_id
    WHERE l.worker_id=th.worker_id AND l.bot_presence_until>${databaseNow(sql)}
      AND CAST(l.bot_journal_pending->>CAST(t.thread_id AS TEXT) AS NUMERIC)>coalesce(j.acked_seq,0))`;
}

function rootHasBackgroundWork(sql: SqlClient.SqlClient) {
  return sql`t.status='completed' AND t.rewind_id IS NULL
    AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.rewind_pending_id IS NULL
    AND EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.thread_id AND i.turn_id=t.id
      AND i.type='background_task' AND i.content->'backgroundTask'->>'providerRunId' IS NOT NULL)`;
}

/**
 * The existing watch still belongs to its original turn and source. Follow only native results with a
 * persisted task link, and stop at the first gap in the thread's executed turns. A provider turn without
 * an end can delay a report while its origin is unknown, but cannot contribute text.
 */
function watchCompletion(sql: SqlClient.SqlClient, rootAllowed: Statement.Fragment) {
  const work = sql`
    WITH RECURSIVE work(id, first_seq, last_seq, status, error) AS (
      SELECT t.id, t.first_seq, t.last_seq, t.status, t.error
      WHERE ${rootAllowed} AND ${noUnscopedInteractionInput(sql, sql`t.thread_id`, sql`t.id`)}
      UNION ALL
      SELECT child.id, child.first_seq, child.last_seq, child.status, child.error
      FROM work parent
      JOIN thread_items i ON i.thread_id=t.thread_id AND i.turn_id=parent.id
        AND i.type='background_task' AND i.content->'backgroundTask'->>'providerRunId' IS NOT NULL
      JOIN turns child ON child.thread_id=i.thread_id AND child.background_task_item_id=i.item_id
      WHERE parent.status='completed' AND child.first_seq>parent.first_seq AND child.rewind_id IS NULL
        AND child.completed_at<=${timeAfter(sql, sql`t.completed_at`, sql`3600`)}
        AND ${noUnscopedInteractionInput(sql, sql`t.thread_id`, sql`child.id`)}
        AND NOT EXISTS(SELECT 1 FROM turn_steers s WHERE s.turn_id=child.id
          AND s.status IN ('pending','accepted','delivered'))
    ), gap AS (
      SELECT u.first_seq, u.trigger,
        (u.status='running' OR (u.status='interrupted' AND u.interrupt_source='system'
          AND u.interrupt_reason=${WORKER_RESTARTED} AND u.last_seq IS NULL AND ${workerReplayPending(sql)})) AS awaiting_result
      FROM turns u
      WHERE u.thread_id=t.thread_id AND u.first_seq>t.first_seq
        AND NOT EXISTS (SELECT 1 FROM work WHERE work.id=u.id)
      ORDER BY u.first_seq LIMIT 1
    ), safe AS (
      SELECT work.* FROM work WHERE NOT EXISTS(SELECT 1 FROM gap WHERE gap.first_seq<=work.first_seq)
    ), unresolved AS (
      SELECT i.status, i.last_seq, n.harness_wakes, n.status AS note_status
      FROM safe
      JOIN thread_items i ON i.thread_id=t.thread_id AND i.turn_id=safe.id
        AND i.type='background_task' AND i.content->'backgroundTask'->>'providerRunId' IS NOT NULL
      LEFT JOIN background_task_notes n ON n.thread_id=i.thread_id AND n.item_id=i.item_id
      WHERE safe.status='completed'
        AND (i.status='in_progress' OR i.last_seq>safe.last_seq)
        AND NOT EXISTS(SELECT 1 FROM turns result JOIN safe confirmed ON confirmed.id=result.id
          WHERE result.thread_id=i.thread_id AND result.background_task_item_id=i.item_id)
    ), deadline AS (
      SELECT ${timeAfter(sql, sql`t.completed_at`, sql`3600`)} AS expires
    ), pending AS (
      SELECT deadline.expires AS check_at FROM deadline WHERE ${databaseNow(sql)}<deadline.expires AND EXISTS (
        SELECT 1 FROM unresolved u LEFT JOIN gap ON true
        WHERE (gap.first_seq IS NULL AND u.status='in_progress')
          OR (u.harness_wakes AND u.note_status<>'cancelled'
            AND (gap.first_seq IS NULL OR (gap.trigger='provider' AND gap.awaiting_result AND gap.first_seq>u.last_seq)))
      )
    )
    SELECT ${
      isSqlite(sql)
        ? sql`json_array(json_object('id',safe.id,'status',safe.status,'error',safe.error,'check_at',pending.check_at,'incomplete',EXISTS(SELECT 1 FROM unresolved)))`
        : sql`safe.id, safe.status, safe.error, pending.check_at, EXISTS(SELECT 1 FROM unresolved) AS incomplete`
    }
    FROM safe LEFT JOIN pending ON true ORDER BY safe.first_seq DESC LIMIT 1
  `;

  return isSqlite(sql)
    ? sql`LEFT JOIN json_each((${work})) continuation ON true`
    : sql`LEFT JOIN LATERAL (${work}) continuation ON true`;
}

/** Keep the audience check and its recursive background-work scan in the delivery transaction.
 * SQLite needs separate reads because both recursive queries expand their source checks. */
export function readWatchCompletions(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    const source = sql`FROM bot_thread_watches w JOIN bots b ON b.id=w.bot_id
      JOIN turns t ON t.id=w.target_turn_id AND t.thread_id=w.target_thread_id JOIN threads th ON th.id=t.thread_id`;

    const due = sql`WHERE b.owner_user_id=${owner} AND th.owner_user_id=b.owner_user_id AND NOT w.delivered
      AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND t.status IN ('completed','failed','interrupted','cancelled') AND ${watchNeedsCheck(sql)}`;

    const order = sql`ORDER BY w.call_id DESC LIMIT 32`;
    const reportable = canReportBotTurn(sql, sql`t.thread_id`, sql`t.id`, { requireSingleOrigin: true });
    let rootAllowed = sql`${rootHasBackgroundWork(sql)} AND ${reportable}`;
    let where = due;

    if (isSqlite(sql)) {
      const candidates = yield* sql<{ call_id: string; allowed: number }>`SELECT w.call_id,
        CASE WHEN ${rootHasBackgroundWork(sql)} THEN ${reportable} ELSE false END AS allowed ${source} ${due} ${order}`;

      if (!candidates.length) return [];
      where = sql`WHERE b.owner_user_id=${owner} AND th.owner_user_id=b.owner_user_id AND w.call_id IN (${uuidSet(
        sql,
        candidates.map((row) => row.call_id),
      )})`;
      rootAllowed = sql`w.call_id IN (${uuidSet(
        sql,
        candidates.filter((row) => row.allowed).map((row) => row.call_id),
      )})`;
    }

    const continuation = (field: "id" | "status" | "error" | "check_at" | "incomplete") =>
      isSqlite(sql) ? sql`continuation.value->>${field}` : sql`continuation.${sql(field)}`;

    return yield* sql<{
      call_id: string;
      bot_id: string;
      target_thread_id: string;
      project_id: string;
      target_turn_id: string;
      result_turn_id: string;
      incomplete: number | boolean;
      last_seq: string;
      check_at: string | Date | null;
      hops: number;
      owner_user_id: string;
      status: string;
      error: string | null;
      title: string;
    }>`SELECT w.*, b.owner_user_id, th.title, th.project_id, CAST(th.last_seq AS TEXT) AS last_seq, ${continuation("check_at")} AS check_at,
        coalesce(${continuation("id")},t.id) AS result_turn_id,
        coalesce(${continuation("status")},t.status) AS status,
        CASE WHEN ${continuation("id")} IS NULL THEN t.error ELSE ${continuation("error")} END AS error,
        ${continuation("incomplete")} IS TRUE AS incomplete
        ${source} ${watchCompletion(sql, rootAllowed)} ${where}
        ${order} ${rowLock(sql, sql`FOR UPDATE OF b, w SKIP LOCKED`)}`;
  });
}
