import { browserHandoffKey, browserQuestion, browserReturnCall } from "./browser-handoff-receipt.ts";
import { decodeAgentBusCall } from "@canopy/domain";
import { Effect, Result } from "effect";
import type { SqlClient } from "effect/sql";
import { botActivityEvent } from "../messengers/bot-activity.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { privateThreadInputs, privateWatchSource } from "./private-thread-report.ts";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import { canReportBotTurn } from "./report-origin.ts";
import { databaseNow, isSqlite, rowLock } from "./storage.ts";
import type { BotCore } from "./store-queue.ts";

/** Start at pending requests. The completion watch may have been delivered before this sweep.
 * A later answer turn can inherit only a handoff we actually posted for that same delegation. */
export function pendingBrowserHandoffs(sql: SqlClient.SqlClient, owner: string) {
  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  return sql`FROM interaction_requests q
    ${join} turns u ON u.id=q.turn_id AND u.thread_id=q.thread_id
    ${join} threads th ON th.id=u.thread_id AND th.owner_user_id=${owner}
    ${join} bot_started_threads started ON started.thread_id=th.id
    ${join} bots b ON b.id=started.bot_id AND b.owner_user_id=th.owner_user_id
    ${join} bot_thread_watches w ON w.bot_id=b.id AND w.target_thread_id=th.id
      AND w.call_id=coalesce(u.bot_call_id,${browserReturnCall(sql, sql`b.id`, sql`u`)})
    WHERE q.status='pending' AND ${browserQuestion(sql)}
      AND q.question_call_id=q.id AND NOT q.question_wait AND q.routed_to='human'
      AND (q.expires_at IS NULL OR q.expires_at>${databaseNow(sql)})
      AND u.status IN ('queued','running','completed') AND u.rewind_id IS NULL
      AND (u.bot_call_id IS NULL OR (u.trigger='bot' AND w.target_turn_id=u.id))
      AND th.settings->>'browserOnly'=${isSqlite(sql) ? 1 : "true"}
      AND th.memory_audience='' AND th.archived_at IS NULL AND th.deleted_at IS NULL
      AND th.moved_to IS NULL AND th.rewind_pending_id IS NULL
      AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND ${botThreadConnection(sql, owner)}
      AND NOT EXISTS (SELECT 1 FROM bot_thread_question_deliveries d WHERE d.call_id=w.call_id AND d.request_id=q.id)`;
}

interface Request {
  thread_id: string;
  turn_id: string;
  request_id: string;
  payload: string;
  project_id: string | null;
  bot_id: string;
  call_id: string;
}

/** Never route browser control through the shared conversation or a bot approval. */
function privateSource(sql: SqlClient.SqlClient, q: Request) {
  const thread = sql`${q.thread_id}`;
  const turn = sql`${q.turn_id}`;

  return sql<{ id: string }>`SELECT t.id FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
    WHERE c.id=${q.call_id} AND t.bot_id=${q.bot_id} AND c.status='completed' AND t.status IN ('running','waiting','completed')
      AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('start_thread','send_message')
      AND coalesce(c.result->>'completion','')<>'unavailable'
      AND ${privateWatchSource(sql)}
      AND ${privateThreadInputs(sql, thread, turn, sql`${q.bot_id}`)}
      AND ${canReportBotTurn(sql, thread, turn, { requireSingleOrigin: true, browserReturnTo: q.bot_id })}`;
}

export function deliverBrowserHandoffs(sql: SqlClient.SqlClient, core: BotCore, owner: string) {
  return Effect.gen(function* () {
    const requests =
      yield* sql<Request>`SELECT q.id AS request_id, q.thread_id, q.turn_id, CAST(q.request AS TEXT) AS payload,
      th.project_id, w.bot_id, w.call_id ${pendingBrowserHandoffs(sql, owner)}
      ORDER BY q.created_at,q.id LIMIT 32 ${rowLock(sql, sql`FOR UPDATE OF b,w,q SKIP LOCKED`)}`;

    for (const q of requests) {
      const receipt = yield* sql`INSERT INTO bot_thread_question_deliveries(call_id,request_id)
        VALUES (${q.call_id},${q.request_id}) ON CONFLICT DO NOTHING RETURNING request_id`;

      if (!receipt.length) continue;
      const decoded = decodeAgentBusCall("ask_user", q.payload);

      if (Result.isFailure(decoded) || decoded.success.tool !== "ask_user" || !decoded.success.args.browser_handoff)
        continue;
      const scope = yield* readBotProjectIds(sql, owner, q.bot_id);

      if (!projectInBotScope(scope, q.project_id ?? "")) continue;
      const [source] = yield* privateSource(sql, q);

      if (!source) continue;
      yield* botActivityEvent(
        sql,
        q.bot_id,
        source.id,
        `${browserHandoffKey}:${q.thread_id}:${q.request_id}`,
        decoded.success.args.questions[0]!.question,
      );
      yield* core.changed(q.bot_id);
    }
  });
}
