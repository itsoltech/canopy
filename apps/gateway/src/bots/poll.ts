import { pendingBrowserHandoffs } from "./browser-handoff.ts";
import { browserQuestion } from "./browser-handoff-receipt.ts";
import {
  botBusy,
  botTime,
  expiredTriggerBatch,
  headTurnJoin,
  triggerEventReady,
  databaseNow,
  isSqlite,
} from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { pendingThreadQuestions, threadQuestionCandidates } from "./thread-questions.ts";
import { watchNeedsCheck } from "./watch-completion.ts";

function pollCandidates(sql: SqlClient.SqlClient, owner: string, now: Date, canClaim: boolean) {
  // SQLite must visit pending watches before looking up their turns in the thread history.
  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  return sql<{ ready: boolean; configured: boolean; questions: boolean; browser: boolean }>`WITH owned AS MATERIALIZED (
    SELECT id FROM bots WHERE owner_user_id=${owner} AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL AND ${ownerModule(sql, owner, "bots")}
  ) SELECT EXISTS(SELECT 1 FROM owned) AS configured,
    (${canClaim} AND EXISTS(SELECT 1 FROM owned b ${headTurnJoin(sql)}
      WHERE t.status IN ('queued','running') AND (t.lease_until IS NULL OR t.lease_until<=${databaseNow(sql)})))
    OR EXISTS(SELECT 1 FROM bot_wakeups w JOIN owned b ON b.id=w.bot_id
      WHERE NOT w.delivered AND NOT w.cancelled AND w.run_at<=${databaseNow(sql)})
    OR EXISTS(SELECT 1 FROM bot_routines r JOIN owned b ON b.id=r.bot_id
      WHERE r.enabled AND r.deleted_at IS NULL AND r.next_run_at<=${botTime(sql, now)})
    OR EXISTS(SELECT 1 FROM bot_thread_watches w JOIN owned b ON b.id=w.bot_id
      ${join} turns t ON t.id=w.target_turn_id ${join} threads th ON th.id=t.thread_id
      WHERE NOT w.delivered AND th.owner_user_id=${owner}
        AND t.status IN ('completed','failed','interrupted','cancelled') AND ${watchNeedsCheck(sql)})
    OR EXISTS(SELECT 1 FROM bot_approvals a JOIN owned b ON b.id=a.bot_id
      WHERE a.parked AND a.kind='approval' AND a.status='pending' AND a.expires_at<=${databaseNow(sql)})
    OR EXISTS(SELECT 1 FROM bot_trigger_events e WHERE e.owner_user_id=${owner}
      AND ${triggerEventReady(sql)})
    OR EXISTS(SELECT 1 FROM bot_trigger_batches x JOIN bot_routines r ON r.id=x.trigger_id JOIN owned b ON b.id=r.bot_id
      WHERE x.status='open' AND NOT ${botBusy(sql, sql`b.id`)})
    OR EXISTS(SELECT 1 FROM bot_trigger_batches x JOIN bot_routines r ON r.id=x.trigger_id JOIN bots b ON b.id=r.bot_id
      WHERE b.owner_user_id=${owner} AND ${expiredTriggerBatch(sql, now)})
    OR EXISTS(SELECT 1 FROM bot_thread_watches w JOIN owned b ON b.id=w.bot_id
      JOIN turn_steers s ON s.id=w.target_steer_id
      WHERE NOT w.delivered AND w.target_turn_id IS NULL AND s.status IN ('delivered','queued')) AS ready,
    EXISTS(SELECT 1 ${threadQuestionCandidates(sql)} AND b.id IN (SELECT id FROM owned)) AS questions,
    EXISTS(SELECT 1 FROM interaction_requests q
      ${join} threads th ON th.id=q.thread_id AND th.owner_user_id=${owner}
      ${join} bot_started_threads started ON started.thread_id=th.id
      WHERE q.status='pending' AND ${browserQuestion(sql)} AND started.bot_id IN (SELECT id FROM owned)) AS browser`;
}

/** Avoid building the full input-origin queries on idle ticks. If another source
 * already requires delivery, the locked transaction checks both paths anyway. */
export function botPoll(sql: SqlClient.SqlClient, owner: string, now: Date, canClaim = true) {
  return Effect.gen(function* () {
    const row = (yield* pollCandidates(sql, owner, now, canClaim))[0]!;
    const configured = Boolean(row.configured);

    if (row.ready) return { configured, ready: true };

    if (row.browser && (yield* sql`SELECT 1 ${pendingBrowserHandoffs(sql, owner)} LIMIT 1`).length)
      return { configured, ready: true };

    if (!row.questions) return { configured, ready: false };

    const questions = yield* sql`SELECT 1 ${pendingThreadQuestions(sql)}
      AND b.owner_user_id=${owner} AND ${ownerModule(sql, owner, "bots")} LIMIT 1`;

    return { configured, ready: questions.length > 0 };
  });
}
