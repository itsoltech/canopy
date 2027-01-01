import { browserQuestion } from "./browser-handoff-receipt.ts";
import { bindWatchReturn, watchReturnsAllowed } from "./watch-return-access.ts";
import { botTime, wakeupRows, isSqlite, rowLock, databaseNow, uuidSet } from "./storage.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/store.ts";
import { nextHop, nextReplyHop } from "./policy.ts";
import { originOf } from "./routines.ts";
import type { BotTurn, StoredCall } from "./types.ts";
import { requiredString, type WakeupRow } from "./store-views.ts";
import type { BotCore } from "./store-queue.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { deliverThreadQuestions, deliverySources } from "./thread-questions.ts";
import { turnReport } from "../store/turn-report.ts";
import { canReportBotTurn, noUnscopedInteractionInput } from "./report-origin.ts";
import { botThreadNoticeTitle, threadNotice } from "./thread-notice.ts";
import { hasThreadNotice, readWatchCompletions } from "./watch-completion.ts";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import {
  ownerThreadReportInputs,
  privateThreadInputs,
  privateDesktopReport,
  privateWatchSource,
  reportWithOwnerInput,
  turnAgentText,
} from "./private-thread-report.ts";

/** Watches of threads and steers, wakeups and reminders. */
export function botWakeups(sql: SqlClient.SqlClient, core: BotCore) {
  const { owned, changed } = core;

  return {
    watchThread: (turn: BotTurn, call: StoredCall, threadId: string, turnId: string, notify = true) =>
      Effect.gen(function* () {
        const hop = nextHop(turn.hops);
        const replyHop = nextReplyHop(turn.hops);

        const input = call.tool.desktopShortcut
          ? isSqlite(sql)
            ? sql`json_set(input,'$.desktopTask',json('true'))`
            : sql`jsonb_set(input,'{desktopTask}','true'::jsonb)`
          : sql`input`;

        yield* sql`UPDATE turns SET trigger = 'bot', author_user_id = NULL, bot_call_id = ${call.id}, hops = ${hop},
          input=${input} WHERE id = ${turnId} AND status = 'queued'`;

        if (!notify) return;
        yield* bindWatchReturn(sql, turn, call, threadId);
        yield* sql`INSERT INTO bot_thread_watches(call_id, bot_id, target_thread_id, target_turn_id, hops)
        VALUES (${call.id}, ${turn.bot_id}, ${threadId}, ${turnId}, ${replyHop}) ON CONFLICT(call_id) DO NOTHING`;
      }),
    watchSteer: (turn: BotTurn, call: StoredCall, threadId: string, steerId: string, notify = true) =>
      Effect.gen(function* () {
        const hops = nextHop(turn.hops);
        const replyHops = nextReplyHop(turn.hops);
        yield* sql`UPDATE turn_steers SET bot_call_id = ${call.id}, author_user_id = NULL, hops = ${hops} WHERE id = ${steerId}`;

        if (!notify) return;
        yield* bindWatchReturn(sql, turn, call, threadId);
        yield* sql`INSERT INTO bot_thread_watches(call_id, bot_id, target_thread_id, target_steer_id, hops)
        VALUES (${call.id}, ${turn.bot_id}, ${threadId}, ${steerId}, ${replyHops}) ON CONFLICT(call_id) DO NOTHING`;
      }),
    wakeup: (turn: BotTurn, call: StoredCall) =>
      Effect.gen(function* () {
        const runAt = new Date(requiredString(call.arguments, "run_at", 100));

        if (!Number.isFinite(runAt.getTime()) || runAt.getTime() <= Date.now())
          return yield* Effect.fail(new Invalid("run_at must be in the future"));
        yield* sql`INSERT INTO bot_wakeups(id, bot_id, prompt, run_at, hops) VALUES (${call.id}, ${turn.bot_id}, ${requiredString(call.arguments, "prompt")}, ${botTime(sql, runAt)}, ${nextHop(turn.hops)}) ON CONFLICT(id) DO NOTHING`;
        yield* changed(turn.bot_id);

        return { schedule_id: call.id };
      }),
    wakeups: (botId: string) =>
      sql<WakeupRow>`SELECT id, prompt, run_at, cancelled, delivered FROM bot_wakeups WHERE bot_id = ${botId} ORDER BY run_at,id`.pipe(
        wakeupRows(sql),
      ),
    cancelReminder: (user: string, botId: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* owned(user, botId, true);

          const r =
            yield* sql`UPDATE bot_wakeups SET cancelled = true WHERE id = ${id} AND bot_id = ${botId} AND NOT delivered RETURNING id`;

          if (!r.length) return yield* Effect.fail(new NotFound("reminder not found"));
          yield* changed(botId);
        }),
      ),
    cancelWakeup: (botId: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const r =
            yield* sql`UPDATE bot_wakeups SET cancelled = true WHERE id = ${id} AND bot_id = ${botId} RETURNING id`;

          yield* changed(botId);

          return { cancelled: r.length > 0 };
        }),
      ),
  };
}

function resolveWatchedSteers(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    const steers = yield* sql<{
      call_id: string;
      target_turn_id: string;
    }>`SELECT w.call_id, CASE WHEN s.status = 'delivered' THEN s.turn_id ELSE s.queued_turn_id END AS target_turn_id
        FROM bot_thread_watches w JOIN turn_steers s ON w.target_steer_id = s.id JOIN bots b ON b.id = w.bot_id
        WHERE b.owner_user_id=${owner} AND NOT w.delivered AND w.target_turn_id IS NULL AND s.status IN ('delivered','queued') AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL ORDER BY w.call_id DESC LIMIT 32 ${rowLock(sql, sql`FOR UPDATE OF b, w SKIP LOCKED`)}`;

    for (const steer of steers)
      yield* sql`UPDATE bot_thread_watches SET target_turn_id = ${steer.target_turn_id} WHERE call_id = ${steer.call_id}`;
  });
}

/** Delivers due watches and wakeups as bot turns. */
export function botDeliveries(sql: SqlClient.SqlClient, core: BotCore) {
  const { changed, enqueue } = core;

  return {
    deliver: (owner: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* lockedOwnerModule(sql, owner, "bots"))) return;
          yield* resolveWatchedSteers(sql, owner);
          yield* deliverThreadQuestions(sql, core, owner);

          const watches = yield* readWatchCompletions(sql, owner);
          const finished: (typeof watches)[number][] = [];

          for (const watch of watches) {
            const scope = yield* readBotProjectIds(sql, owner, watch.bot_id);

            if (
              !projectInBotScope(scope, watch.project_id) &&
              (watch.result_turn_id !== watch.target_turn_id ||
                !(yield* privateDesktopReport(sql, owner, watch.call_id)))
            )
              yield* sql`UPDATE bot_thread_watches SET delivered = true WHERE call_id = ${watch.call_id}`;
            else if (watch.check_at)
              yield* sql`UPDATE bot_thread_watches SET continuation_checked_seq=CAST(${watch.last_seq} AS BIGINT),
                continuation_check_at=${watch.check_at} WHERE call_id=${watch.call_id}`;
            else finished.push(watch);
          }

          const watchSources = yield* deliverySources(
            sql,
            finished.map((w) => w.call_id),
          );

          const privateCalls = finished.length
            ? yield* sql<{ id: string }>`SELECT c.id FROM bot_thread_watches w
              JOIN threads th ON th.id=w.target_thread_id AND th.owner_user_id=${owner} AND th.memory_audience=''
              JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
              WHERE c.id IN (${uuidSet(
                sql,
                finished.map((w) => w.call_id),
              )}) AND ${privateWatchSource(sql)}
                AND ${privateThreadInputs(sql, sql`th.id`, sql`w.target_turn_id`, sql`w.bot_id`)}`
            : [];

          const privateReports = new Set(privateCalls.map((row) => row.id));

          const results = yield* watchTexts(
            sql,
            finished.map((w) => ({
              call: w.call_id,
              thread: w.target_thread_id,
              turn: w.result_turn_id,
              root: w.target_turn_id,
            })),
            [...privateReports],
          );

          for (const watch of finished) {
            const text = results.get(watch.call_id);
            const source = watchSources.get(watch.call_id);
            const origin = originOf(source);

            if (
              text !== undefined &&
              (source?.origin_enabled ?? true) &&
              (yield* core.originEnabled(source)) &&
              (yield* watchReturnsAllowed(sql, [watch.call_id])) &&
              !(yield* hasThreadNotice(sql, watch.bot_id, watch.target_turn_id, source))
            ) {
              const title = botThreadNoticeTitle(watch.title);

              const input = privateReports.has(watch.call_id)
                ? yield* ownerThreadReportInputs(sql, owner, watch.target_thread_id, watch.target_turn_id)
                : "";

              const { message, failure } = turnReport(watch.status, watch.error, text, 80_000 - input.length);
              const report = reportWithOwnerInput(input, message);

              yield* enqueue(
                watch.owner_user_id,
                watch.bot_id,
                watch.incomplete
                  ? `Thread ${title} (${watch.target_thread_id}): the last confirmed turn ended as ${watch.status}. A background follow-up could not be confirmed.\n${report}`
                  : `Thread ${title} (${watch.target_thread_id}) ended: ${watch.status}.\n${report}`,
                `thread:${watch.call_id}`,
                {
                  hops: watch.hops,
                  sender: watch.target_thread_id,
                  event: true,
                  displayText: watch.incomplete
                    ? `“${title}” has a partial result`
                    : threadNotice(title, watch.status, "", failure),
                  ...origin,
                },
              );
            }

            yield* sql`UPDATE bot_thread_watches SET delivered = true WHERE call_id = ${watch.call_id}`;
          }

          const wakeups = yield* sql<{
            id: string;
            bot_id: string;
            prompt: string;
            hops: number;
            owner_user_id: string;
          }>`SELECT w.*, b.owner_user_id FROM bot_wakeups w JOIN bots b ON b.id = w.bot_id
        WHERE b.owner_user_id=${owner} AND NOT w.delivered AND NOT w.cancelled AND w.run_at <= ${databaseNow(sql)} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL ORDER BY w.run_at,w.id LIMIT 32 ${rowLock(sql, sql`FOR UPDATE OF b, w SKIP LOCKED`)}`;

          const wakeSources = yield* deliverySources(
            sql,
            wakeups.map((w) => w.id),
          );

          for (const wake of wakeups) {
            const source = wakeSources.get(wake.id);

            if ((source?.origin_enabled ?? true) && (yield* core.originEnabled(source)))
              yield* enqueue(wake.owner_user_id, wake.bot_id, wake.prompt, `wakeup:${wake.id}`, {
                hops: wake.hops,
                sender: "system",
                event: true,
                ...originOf(source),
              });
            yield* sql`UPDATE bot_wakeups SET delivered = true WHERE id = ${wake.id}`;
            yield* changed(wake.bot_id);
          }
        }),
      ),
  };
}

/** Ending a turn to await browser control is not a final report. The resumed thread reports explicitly.
 * Fetch a text prefix, never complete tool payloads. JS slicing retains the historical UTF-16 limit. */
export const watchTexts = (
  sql: SqlClient.SqlClient,
  requested: readonly { call?: string; thread: string; turn: string; root?: string }[],
  privateCalls: readonly string[] = [],
) =>
  sql<{
    call: string;
    text: string;
  }>`WITH requested(call,thread,turn,root) AS (
    ${
      isSqlite(sql)
        ? sql`SELECT coalesce(value->>'call',value->>'turn'),value->>'thread',value->>'turn',
        coalesce(value->>'root',value->>'turn') FROM json_each(${JSON.stringify(requested)})`
        : sql`SELECT * FROM unnest(${requested.map((r) => r.call ?? r.turn)}::uuid[],${requested.map((r) => r.thread)}::uuid[],
          ${requested.map((r) => r.turn)}::uuid[],${requested.map((r) => r.root ?? r.turn)}::uuid[])`
    }
    )
    SELECT r.call, ${turnAgentText(sql, sql`r.thread`, sql`r.turn`)} AS text FROM requested r
  WHERE NOT EXISTS (SELECT 1 FROM interaction_requests q WHERE q.thread_id=r.thread AND q.turn_id=r.root
      AND q.status='pending' AND q.question_call_id=q.id AND NOT q.question_wait AND ${browserQuestion(sql)})
    AND (r.call IN (${uuidSet(sql, privateCalls)}) OR (${canReportBotTurn(sql, sql`r.thread`, sql`r.turn`, { includeApprovedAnswers: true })}
    AND (r.root=r.turn OR (${canReportBotTurn(sql, sql`r.thread`, sql`r.root`, { requireSingleOrigin: true })}
      AND ${noUnscopedInteractionInput(sql, sql`r.thread`, sql`r.root`)}
      AND ${noUnscopedInteractionInput(sql, sql`r.thread`, sql`r.turn`)}))))`.pipe(
    Effect.map((rows) => new Map(rows.map((row) => [row.call, row.text.slice(0, 80000)]))),
  );
