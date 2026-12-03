import { botTime, rowLock, databaseNow } from "./storage.ts";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots } from "@canopy/contracts";
import cronstrue from "cronstrue";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { cronProblem, nextCronRun, nextStoredCronRun } from "../store/cron.ts";
import { Invalid, NotFound } from "../store/store.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { stoppedRoutineActivity } from "./routine-activity.ts";
import { nextHop } from "./policy.ts";
import type { BotRow, BotTurn } from "./types.ts";

export const ROUTINE_LIMIT = 20;
export const ROUTINE_MIN_MINUTES = 15;

interface RoutineRow {
  id: string;
  bot_id: string;
  title: string;
  instructions: string;
  cron: string;
  timezone: string;
  schedule_text: string;
  enabled: boolean;
  hops: number;
  created_at: Date;
  updated_at: Date;
  last_run_at: Date | null;
  next_run_at: Date | null;
  last_outcome: string;
  run_count: number;
}

export interface RoutineOrigin {
  routineId?: string;
  routineTitle?: string;
  conversationId?: string;
  slackContextEpoch?: string | bigint | null;
}

export interface RoutinePatch {
  title?: string;
  instructions?: string;
  cron?: string;
  timezone?: string;
  enabled?: boolean;
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | Invalid | NotFound>;

interface Hooks {
  owned(user: string, botId: string, lock?: boolean): Fx<BotRow>;
  changed(botId: string): Fx<unknown>;
  enqueue(
    user: string,
    botId: string,
    input: string,
    requestId: string,
    options: RoutineOrigin & { hops?: number; sender?: string; event?: boolean },
  ): Fx<string>;
}

const at = (date: Date | null) => (date ? timestampFromDate(new Date(date)) : undefined);

export const routineView = (r: RoutineRow) =>
  create(bots.BotRoutineSchema, {
    id: r.id,
    botId: r.bot_id,
    title: r.title,
    instructions: r.instructions,
    cron: r.cron,
    timezone: r.timezone,
    scheduleText: r.schedule_text,
    enabled: Boolean(r.enabled),
    createdAt: at(r.created_at),
    updatedAt: at(r.updated_at),
    lastRunAt: at(r.last_run_at),
    nextRunAt: at(r.next_run_at),
    lastOutcome: r.last_outcome,
    runCount: r.run_count,
  });

export const originOf = (
  turn: Pick<BotTurn, "routine_id" | "routine_title" | "conversation_id" | "slack_context_epoch"> | undefined,
): RoutineOrigin => ({
  ...(turn?.routine_id && { routineId: turn.routine_id, routineTitle: turn.routine_title }),
  ...(turn?.conversation_id && {
    conversationId: turn.conversation_id,
    slackContextEpoch: turn.slack_context_epoch ?? null,
  }),
});

const checked = (patch: RoutinePatch, now: Date) =>
  Effect.try({
    try: () => {
      const title = patch.title?.trim() ?? "";
      const instructions = patch.instructions?.trim() ?? "";
      const cron = patch.cron?.trim().replace(/\s+/g, " ") ?? "";
      const timezone = patch.timezone?.trim() || "UTC";

      // oxlint-disable-next-line no-control-regex -- a routine title is one line of visible text
      if (!title || title.length > 120 || /[\x00-\x1f]/.test(title))
        throw new Invalid("title is required (at most 120 characters, one line)");

      if (!instructions || instructions.length > 32_000)
        throw new Invalid("instructions are required (at most 32000 characters)");

      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone }).format(now);
      } catch {
        throw new Invalid("unknown IANA timezone");
      }

      const problem = cronProblem(cron, timezone, ROUTINE_MIN_MINUTES, now);

      if (problem) throw new Invalid(problem);
      const next = nextCronRun(cron, timezone, now);

      if (!next) throw new Invalid("cron has no future runs");

      return {
        title,
        instructions,
        cron,
        timezone,
        next,
        schedule: cronstrue.toString(cron, { use24HourTimeFormat: true, throwExceptionOnParseError: true }),
      };
    },
    catch: (e) => (e instanceof Invalid ? e : new Invalid("invalid cron expression")),
  });

/** One bot per transaction; bot -> routine -> turn remains the lock order. */
function deliverRoutines(sql: SqlClient.SqlClient, hooks: Hooks, user: string, now: Date) {
  return Effect.gen(function* () {
    for (let i = 0; i < 100; i++) {
      const claimed = yield* sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* lockedOwnerModule(sql, user, "bots"))) return false;

          const dueBots = yield* sql<{ id: string }>`SELECT b.id FROM bots b
            WHERE b.owner_user_id=${user} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
            AND EXISTS(SELECT 1 FROM bot_routines r WHERE r.bot_id=b.id AND r.enabled
              AND r.deleted_at IS NULL AND r.next_run_at<=${botTime(sql, now)})
            ORDER BY b.id ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)} LIMIT 1`;

          for (const b of dueBots) {
            const due = yield* sql<
              Pick<
                RoutineRow,
                "id" | "title" | "cron" | "timezone" | "hops" | "next_run_at" | "run_count" | "last_outcome"
              > & { pending: boolean }
            >`SELECT r.id,r.title,r.cron,r.timezone,r.hops,r.next_run_at,r.run_count,r.last_outcome,
              EXISTS(SELECT 1 FROM bot_turns t WHERE t.routine_id=r.id AND t.status IN ('queued','running','waiting')) AS pending
              FROM bot_routines r WHERE r.bot_id=${b.id} AND r.enabled AND r.deleted_at IS NULL
              AND r.next_run_at<=${botTime(sql, now)} ORDER BY r.id ${rowLock(sql, sql`FOR UPDATE OF r`)}`;

            for (const r of due) {
              const next = nextStoredCronRun(r.cron, r.timezone, now);

              const enqueue = Boolean(next) && !r.pending;

              if (enqueue) {
                const input = `Background routine: ${r.title}\nRoutine ID: ${r.id}\nScheduled for: ${new Date(r.next_run_at!).toISOString()}\nCurrent time: ${now.toISOString()} (${r.timezone})\nRun: ${r.run_count + 1}\nPrevious outcome: ${r.last_outcome || "No previous run"}`;
                yield* hooks.enqueue(user, b.id, input, `routine:${r.id}:${new Date(r.next_run_at!).toISOString()}`, {
                  hops: r.hops,
                  sender: "system",
                  event: true,
                  routineId: r.id,
                  routineTitle: r.title,
                });
              }

              // Claim and enqueue commit together. Downtime coalesces to one occurrence.
              yield* sql`UPDATE bot_routines SET next_run_at=${botTime(sql, next ?? null)},enabled=${Boolean(next)},updated_at=${databaseNow(sql)},
                last_run_at=CASE WHEN ${enqueue} THEN ${botTime(sql, now)} ELSE last_run_at END,
                run_count=run_count+${enqueue ? 1 : 0},
                last_outcome=CASE WHEN ${enqueue} THEN 'Running' ELSE last_outcome END WHERE id=${r.id}`;
            }

            yield* hooks.changed(b.id);
          }

          return dueBots.length > 0;
        }),
      );

      if (!claimed) break;
    }
  });
}

/** Interrupts a routine's or trigger's queued and running turns and discards their open cards. */
export const stopRoutine = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    const stopped = yield* sql<{
      id: string;
    }>`UPDATE bot_turns SET status = 'interrupted', lease_token = NULL, lease_until = NULL, finished_at = ${databaseNow(sql)}
    WHERE routine_id = ${id} AND status IN ('queued','running','waiting') RETURNING id`;

    yield* stoppedRoutineActivity(
      sql,
      stopped.map((turn) => turn.id),
    );

    if (stopped.length) yield* sql`UPDATE bot_routines SET last_outcome = 'Stopped' WHERE id = ${id}`;
    yield* sql`UPDATE bot_approvals SET status = 'discarded', answered_at = ${databaseNow(sql)} WHERE status = 'pending'
    AND turn_id IN (SELECT id FROM bot_turns WHERE routine_id = ${id} AND status = 'interrupted')`;
    // Parked cards of earlier runs would start continuations of a routine that no longer runs.
    yield* sql`UPDATE bot_approvals SET status = 'discarded', answered_at = ${databaseNow(sql)} WHERE parked AND status = 'pending'
    AND turn_id IN (SELECT id FROM bot_turns WHERE routine_id = ${id})`;
  });

/** Mutation callers preserve bot -> routine -> turn lock order. */
export function routineStore(sql: SqlClient.SqlClient, hooks: Hooks) {
  const rows = (botId: string) =>
    sql<RoutineRow>`SELECT * FROM bot_routines WHERE bot_id = ${botId} AND kind = 'routine' AND deleted_at IS NULL ORDER BY created_at, id`;

  const get = (botId: string, id: string) =>
    sql<RoutineRow>`SELECT * FROM bot_routines WHERE id = ${id} AND bot_id = ${botId} AND kind = 'routine' AND deleted_at IS NULL`.pipe(
      Effect.flatMap((r) => (r[0] ? Effect.succeed(r[0]) : Effect.fail(new NotFound("routine not found")))),
    );

  const stop = (id: string) => stopRoutine(sql, id);

  const update = (user: string, botId: string, id: string, patch: RoutinePatch, now: Date) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (patch.enabled && !(yield* lockedOwnerModule(sql, user, "bots")))
          return yield* Effect.fail(new Invalid(moduleDisabledMessage("bots")));
        yield* hooks.owned(user, botId, true);
        const old = yield* get(botId, id);
        const c = yield* checked({ ...old, ...patch }, now);
        const enabled = patch.enabled ?? old.enabled;
        const timingChanged = c.cron !== old.cron || c.timezone !== old.timezone || enabled !== Boolean(old.enabled);

        const r =
          (yield* sql<RoutineRow>`UPDATE bot_routines SET title = ${c.title}, instructions = ${c.instructions}, cron = ${c.cron}, timezone = ${c.timezone},
      schedule_text = ${c.schedule}, enabled = ${enabled}, next_run_at = ${botTime(sql, enabled ? (timingChanged ? c.next : old.next_run_at) : null)}, updated_at = ${databaseNow(sql)}
      WHERE id = ${id} RETURNING *`)[0]!;

        if (!enabled) yield* stop(id);
        yield* hooks.changed(botId);

        return routineView(r);
      }),
    );

  return {
    routines: (user: string, botId: string) =>
      Effect.gen(function* () {
        yield* hooks.owned(user, botId);

        return (yield* rows(botId)).map(routineView);
      }),
    createRoutine: (user: string, turn: BotTurn, id: string, patch: RoutinePatch, now: Date) =>
      Effect.gen(function* () {
        yield* hooks.owned(user, turn.bot_id, true);

        if ((yield* rows(turn.bot_id)).length >= ROUTINE_LIMIT)
          return yield* Effect.fail(new Invalid(`at most ${ROUTINE_LIMIT} routines per bot`));

        const settings = (yield* sql<{
          timezone: string | null;
        }>`SELECT settings->>'timezone' AS timezone FROM user_settings WHERE user_id = ${user}`)[0];

        const c = yield* checked({ ...patch, timezone: patch.timezone?.trim() || settings?.timezone || "UTC" }, now);

        const hops = yield* Effect.try({
          try: () => nextHop(turn.hops),
          catch: (error) => (error instanceof Invalid ? error : new Invalid("Invalid message counter.")),
        });

        const r =
          (yield* sql<RoutineRow>`INSERT INTO bot_routines(id, bot_id, title, instructions, cron, timezone, schedule_text, next_run_at, hops)
        VALUES (${id}, ${turn.bot_id}, ${c.title}, ${c.instructions}, ${c.cron}, ${c.timezone}, ${c.schedule}, ${botTime(sql, c.next)}, ${hops}) RETURNING *`)[0]!;

        yield* hooks.changed(turn.bot_id);

        return routineView(r);
      }),
    updateRoutine: update,
    deleteRoutine: (user: string, botId: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* hooks.owned(user, botId, true);
          yield* get(botId, id);
          yield* sql`UPDATE bot_routines SET deleted_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}, enabled = false, next_run_at = NULL WHERE id = ${id}`;
          yield* stop(id);
          yield* hooks.changed(botId);

          return { deleted: true };
        }),
      ),
    deliverRoutines: (user: string, now: Date) => deliverRoutines(sql, hooks, user, now),
  };
}
