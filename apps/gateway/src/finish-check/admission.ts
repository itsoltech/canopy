import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-turn.ts";
import { NotFound } from "../store/errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { botFinishSource } from "./bot-source.ts";
import { finishPacket, warrantsText } from "./assessment.ts";
import { finishPolicy } from "./policy.ts";
import type { FinishKey } from "./types.ts";

const dailyChecks = 100;
const dailyTokens = 500_000;
const finishReservation = 8_000;

export function finishSample(sourceId: string) {
  return createHash("sha256").update(sourceId).digest().readUInt32LE(0) % 100;
}

export function enqueueFinishCheck(sql: SqlClient.SqlClient, key: FinishKey) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql)) return false;
      const scope = key.kind === "thread" ? "project" : key.kind;

      const configured = yield* sql`SELECT 1 FROM finish_policies WHERE owner_user_id=${key.owner}
      AND (kind=${scope} AND scope_id=${key.scopeId} OR kind='project' AND scope_id=${key.projectId ?? null})
      AND mode NOT IN ('off','inherit') LIMIT 1`;

      if (!configured.length) return false;

      const policy = yield* finishPolicy(sql, key.owner, scope, key.scopeId).pipe(
        Effect.catchIf(
          (e) => e instanceof NotFound,
          () => Effect.succeed(undefined),
        ),
      );

      if (!policy || policy.effectiveMode === "off") return false;

      const origins = {
        thread: sql`SELECT u.queued_at AS created_at FROM turns u JOIN threads t ON t.id=u.thread_id
        WHERE u.id=${key.sourceId} AND t.id=${key.actorId} AND t.project_id=${key.scopeId}
          AND t.project_id=${key.projectId ?? null} AND t.owner_user_id=${key.owner} AND u.status='completed'
          AND u.rewind_id IS NULL AND u.author_user_id=${key.owner} AND u.goal_id IS NULL`,
        room: sql`SELECT j.created_at FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id
        WHERE j.id=${key.sourceId} AND j.bot_id=${key.actorId} AND r.id=${key.scopeId} AND r.owner_user_id=${key.owner}
          AND j.role<>'consult' AND j.epoch=r.epoch AND r.project_id=${key.projectId ?? null} AND j.status='running'`,
        bot: sql`SELECT t.created_at,m.text AS request,(SELECT a.text FROM bot_messages a WHERE a.turn_id=t.id AND a.message_key='answer') AS answer,
        (EXISTS(SELECT 1 FROM bot_tool_calls k WHERE k.turn_id=t.id) OR EXISTS(SELECT 1 FROM bot_messages steer
         WHERE steer.turn_id=t.id AND steer.message_key LIKE 'steer:%')) AS has_activity FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id JOIN bots b ON b.id=t.bot_id
        WHERE t.id=${key.sourceId} AND t.status='completed' AND b.id=${key.actorId} AND b.id=${key.scopeId}
          AND b.owner_user_id=${key.owner} AND ${key.projectId ?? null} IS NULL AND ${ownerBotInput(sql)}`,
      };

      const [source] = yield* sql<{
        created_at: string;
        request?: string;
        answer?: string;
        has_activity?: number;
      }>`${origins[key.kind]}`;

      if (!source || Date.parse(source.created_at) < policy.changedMs) return false;
      const sample = finishSample(key.sourceId);

      if (policy.effectiveMode === "shadow" && sample >= 5) return false;

      if (
        key.kind === "bot" &&
        !source.has_activity &&
        !warrantsText(source.request ?? "", source.answer ?? "") &&
        !(policy.effectiveMode === "shadow" && sample < 1)
      )
        return false;
      const now = Date.now();
      const day = Math.floor(now / 86_400_000) * 86_400_000;
      const budgetKind = key.projectId ? "project" : "bot";
      const budgetId = key.projectId ?? key.scopeId;
      yield* sql`DELETE FROM finish_budget_reservations WHERE owner_user_id=${key.owner} AND day_ms<${day - 86_400_000}`;

      const [result] = yield* sql<{
        id: string;
      }>`INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,actor_id,source_id,project_id,mode,policy_changed_ms,state,created_ms,deadline_ms)
      SELECT ${Bun.randomUUIDv7()},${key.owner},${key.kind},${key.scopeId},${key.actorId},${key.sourceId},
        ${key.projectId ?? null},${policy.effectiveMode},${policy.changedMs},'queued',${now},${now + 30_000}
      FROM (SELECT count(*) AS checks,coalesce(sum(tokens),0) AS spent FROM finish_budget_reservations
        WHERE owner_user_id=${key.owner} AND scope_kind=${budgetKind} AND scope_id=${budgetId} AND day_ms=${day}) totals WHERE checks<${dailyChecks} AND spent+${finishReservation}<=${dailyTokens}
      ON CONFLICT(owner_user_id,kind,source_id,actor_id) DO NOTHING RETURNING id`;

      if (!result) return false;

      if (key.kind === "bot") {
        const original = yield* botFinishSource(sql, {
          source_id: key.sourceId,
          actor_id: key.actorId,
          owner_user_id: key.owner,
        });

        if (!original) {
          yield* sql`UPDATE finish_checks SET state='finished',verdict='unknown',decision='unavailable' WHERE id=${result.id}`;

          return false;
        }

        yield* sql`UPDATE finish_checks SET digest=${finishPacket(original).digest} WHERE id=${result.id}`;
      }

      yield* sql`INSERT INTO finish_budget_reservations(id,owner_user_id,scope_kind,scope_id,day_ms,tokens)
      VALUES(${result.id},${key.owner},${budgetKind},${budgetId},${day},${finishReservation})`;

      return policy.effectiveMode !== "shadow";
    }),
  );
}

/** Called inside the same transaction that inserts the advisor follow-up. Shadow does not affect that path. */
export function claimAdvisorReaction(sql: SqlClient.SqlClient, turnId: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return true;

    const [job] = yield* sql<{ id: string; reaction: string }>`SELECT id,reaction FROM finish_checks
      WHERE kind='thread' AND source_id=${turnId} AND mode<>'shadow'`;

    if (!job) return true;

    const claimed =
      yield* sql`UPDATE finish_checks SET reaction='advisor' WHERE id=${job.id} AND reaction='' AND decision<>'stopped' RETURNING id`;

    return Boolean(claimed.length);
  });
}
