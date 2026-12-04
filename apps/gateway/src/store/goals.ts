import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { insertTurn } from "./turn-record.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { GoalStateSchema, ui, type GoalState } from "@canopy/contracts";
import { goalStatusAfterFailure, goalStatusFromHarness, isFinished, type GoalStatus } from "@canopy/domain";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { NotFound } from "./errors.ts";
import type { TurnRow } from "./rows.ts";
import { GOAL_ADJUSTMENT_FAILED, goalTargetAdmitted, NO_GOAL_BUDGET, NO_NATIVE_GOAL } from "./goal-provider-switch.ts";
import { goalReportBinding, normalizedObjective, recordBindingUsage } from "./goal-provider-usage.ts";
import { queryMethods } from "../diagnostics/query-context.ts";

/**
 * Goals of the harness (docs/goals.md): the harness drives them, the gateway records what it reports
 * (goal_state events, applied by Ingest in the event's transaction) and what the user asked for in the UI.
 * At most one open goal per thread (goals_one_open).
 */

type Fx<A> = Effect.Effect<A, SqlError.SqlError | NotFound>;

export interface GoalRow {
  id: string;
  thread_id: string;
  objective: string;
  status: GoalStatus;
  created_by: string;
  token_budget: bigint | string | null;
  tokens_used: bigint | string;
  time_used_seconds: number;
  turns_used: number;
  last_reason: string | null;
  native_status: string | null;
  provider_resume_switch_id: string | null;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
  /** The last goal command failed on the worker (cleared by the next one). */
  error: string | null;
  error_at: Date | null;
}

/** Preserve exact token counters while returning the timestamps and bounded counts expected by callers. */
export const goalRows = (sql: SqlClient.SqlClient) => (query: Effect.Effect<readonly GoalRow[], SqlError.SqlError>) =>
  isSqlite(sql)
    ? query.pipe(
        Effect.provideService(SqlClient.SafeIntegers, true),
        Effect.map((rows) =>
          rows.map((row) => ({
            ...row,
            time_used_seconds: Number(row.time_used_seconds),
            turns_used: Number(row.turns_used),
            created_at: new Date(row.created_at),
            updated_at: new Date(row.updated_at),
            finished_at: row.finished_at && new Date(row.finished_at),
            error_at: row.error_at && new Date(row.error_at),
          })),
        ),
      )
    : query;

export function toUiGoal(row: GoalRow): ui.Goal {
  return create(ui.GoalSchema, {
    id: row.id,
    threadId: row.thread_id,
    objective: row.objective,
    status: row.status,
    createdBy: row.created_by,
    tokenBudget: BigInt(row.token_budget ?? 0),
    tokensUsed: BigInt(row.tokens_used),
    timeUsedSeconds: BigInt(row.time_used_seconds),
    iterations: row.turns_used,
    lastReason: row.last_reason ?? "",
    nativeStatus: row.native_status ?? "",
    createdAt: timestampFromDate(new Date(row.created_at)),
    updatedAt: timestampFromDate(new Date(row.updated_at)),
    ...(row.finished_at && { finishedAt: timestampFromDate(new Date(row.finished_at)) }),
    error: row.error ?? "",
    ...(row.error_at && { errorAt: timestampFromDate(new Date(row.error_at)) }),
  });
}

/** Open goal first, else the most recently created one. */
const latestGoal = (sql: SqlClient.SqlClient, threadId: string) =>
  sql<GoalRow>`
    SELECT * FROM goals WHERE thread_id = ${threadId}
     ORDER BY (status NOT IN ('achieved', 'cancelled')) DESC, created_at DESC LIMIT 1`.pipe(
    goalRows(sql),
    Effect.map((rows) => rows[0]),
  );

/** Objectives compared as the harness may echo them (trimmed, whitespace collapsed). */
const sameObjective = (a: string, b: string) => normalizedObjective(a) === normalizedObjective(b);

/**
 * Applies a harness report to the thread's goals, inside the ingest transaction. Returns the goal it changed.
 *
 * - The goal the report belongs to: the open one when the report's turn works for it or the objective matches;
 *   a different objective means the harness set a new goal itself (created_by = provider), replacing the open one.
 * - The status follows the harness, except that a pause or clear the user asked for is kept (goalStatusFromHarness).
 * - Usage as the harness counts it; iterations = Codex continuation turns, Claude evaluator checks.
 */
export const applyGoalState = (sql: SqlClient.SqlClient, threadId: string, turnId: string, state: GoalState) =>
  Effect.gen(function* () {
    const origin = yield* goalReportBinding(sql, threadId, turnId, state);

    if (!origin) return;

    if (origin.historical) {
      yield* recordBindingUsage(sql, origin.goalId, origin.bindingId, origin.provider, state);

      return origin.goalId;
    }

    const { active, turnGoal } = origin;
    const provider = active.provider;

    if (provider !== "claude" && provider !== "codex") return undefined;
    const cleared = state.cleared || state.nativeStatus === "cleared";

    const open = (yield* sql<GoalRow>`
      SELECT * FROM goals WHERE thread_id = ${threadId} AND status NOT IN ('achieved', 'cancelled') ${rowLock(sql)}`.pipe(
      goalRows(sql),
    ))[0];

    // A reused target can report its previous evaluator before the platform installs this goal.
    if (open?.provider_resume_switch_id) {
      if (open.native_status && sameObjective(open.objective, state.objective)) {
        yield* recordBindingUsage(sql, open.id, active.binding_id, provider, state);

        return open.id;
      }

      return;
    }

    let goal =
      open && (cleared || !state.objective || turnGoal === open.id || sameObjective(open.objective, state.objective))
        ? open
        : undefined;

    if (!goal && !open) {
      // Late reports of a goal that already ended update it: Codex usage after complete, or the harness
      // confirming a clear the user asked for (the goal was closed when they asked).
      const latest = yield* latestGoal(sql, threadId);

      if (latest && ((cleared && !state.objective) || sameObjective(latest.objective, state.objective))) goal = latest;
    }

    if (!goal) {
      if (cleared || !state.objective) return undefined;

      if (open) {
        yield* sql`UPDATE goals SET status = 'cancelled', last_reason = 'replaced by a new goal', finished_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)} WHERE id = ${open.id}`;
      }

      const id = Bun.randomUUIDv7();
      yield* sql`
        INSERT INTO goals (id, thread_id, objective, status, created_by, native_status)
        VALUES (${id}, ${threadId}, ${state.objective}, 'active', 'provider', ${state.nativeStatus || null})`;
      goal = (yield* sql<GoalRow>`SELECT * FROM goals WHERE id = ${id}`.pipe(goalRows(sql)))[0]!;
    }

    // A finished goal stays finished: late reports only update its usage.
    const technicalPause = active.preparing && goal.status === "active" && (cleared || state.nativeStatus === "paused");

    const awaitingBudgetPause =
      goal.status === "budget_limited" &&
      goal.token_budget !== null &&
      BigInt(goal.tokens_used) >= BigInt(goal.token_budget) &&
      ["active", "paused"].includes(state.nativeStatus);

    const status =
      isFinished(goal.status) || technicalPause || awaitingBudgetPause
        ? goal.status
        : goalStatusFromHarness(provider, state.nativeStatus, cleared, goal.status);

    if (turnId)
      yield* sql`UPDATE turns SET goal_id = ${goal.id} WHERE id = ${turnId} AND thread_id = ${threadId} AND goal_id IS NULL`;

    yield* sql`INSERT INTO goal_provider_usage(goal_id,binding_id,provider,profile_id,session_id,tokens_used,time_used_seconds,iterations)
      SELECT g.id,${active.binding_id},${provider},${active.profile_id},${active.session_id},g.tokens_used,g.time_used_seconds,g.turns_used
      FROM goals g WHERE g.id=${goal.id} AND NOT EXISTS (SELECT 1 FROM goal_provider_usage b WHERE b.goal_id=g.id)
      ON CONFLICT DO NOTHING`;
    yield* recordBindingUsage(sql, goal.id, active.binding_id, provider, state);
    const native = JSON.stringify(toJson(GoalStateSchema, state));
    yield* sql`
      UPDATE goals SET status = ${status},
                       native_status = ${cleared ? "cleared" : state.nativeStatus || goal.native_status},
                       native_state = ${native},
                       token_budget = CASE WHEN EXISTS (SELECT 1 FROM goal_provider_usage b WHERE b.goal_id=goals.id AND b.binding_id<>${active.binding_id})
                         THEN token_budget ELSE coalesce(${state.tokenBudget > 0n ? state.tokenBudget : null}, token_budget) END,
                       last_reason = coalesce(${state.lastReason || null}, last_reason),
                       finished_at = CASE WHEN ${status} IN ('achieved', 'cancelled') THEN coalesce(finished_at, ${databaseNow(sql)}) ELSE NULL END,
                       updated_at = ${databaseNow(sql)}
       WHERE id = ${goal.id}`;

    return goal.id;
  });

export class GoalStore extends Context.Service<
  GoalStore,
  {
    /** Open goal, else the most recent one; undefined when the thread never had a goal. */
    latest(threadId: string): Fx<GoalRow | undefined>;
    goal(goalId: string): Fx<GoalRow>;
    /** A goal the user set: replaces the open one (cancelled). */
    create(input: { threadId: string; objective: string; tokenBudget: bigint; userId: string }): Fx<GoalRow>;
    /** The user's pause, resume or clear (a new command: the last one's error goes). */
    setStatus(goalId: string, status: GoalStatus): Fx<GoalRow>;
    /**
     * A goal command (SetGoal) failed on the worker: the error is kept and the status goes back to what the
     * harness last reported (goalStatusAfterFailure), unless another goal of the thread is open by now.
     */
    commandFailed(goalId: string, error: string): Fx<GoalRow>;
    /** A Claude goal turn (/goal …) could not start: the error is kept on the turn's goal (no status rollback). */
    turnFailed(turnId: string, error: string): Fx<GoalRow | undefined>;
    /** The harness took the command: a previous error goes. Undefined when there was none. */
    commandSucceeded(goalId: string): Fx<GoalRow | undefined>;
    /** Claude: /goal as a queued turn of the goal. */
    enqueueGoalTurn(input: { threadId: string; goalId: string; text: string; turnId?: string }): Fx<TurnRow>;
  }
>()("canopy/gateway/GoalStore") {
  static readonly layer = Layer.effect(
    GoalStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const goal = (goalId: string) =>
        sql<GoalRow>`SELECT * FROM goals WHERE id = ${goalId}`.pipe(
          goalRows(sql),
          Effect.flatMap((rows) => (rows[0] ? Effect.succeed(rows[0]) : Effect.fail(new NotFound("goal not found")))),
        );

      const store = GoalStore.of({
        latest: (threadId) => latestGoal(sql, threadId),
        goal,
        create: ({ threadId, objective, tokenBudget, userId }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE goals SET status = 'cancelled', last_reason = 'replaced by a new goal', finished_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
                 WHERE thread_id = ${threadId} AND status NOT IN ('achieved', 'cancelled')`;
              const id = Bun.randomUUIDv7();
              yield* sql`
                INSERT INTO goals (id, thread_id, objective, status, created_by, created_by_user_id, token_budget,provider_resume_switch_id)
                SELECT ${id},t.id,${objective},'active','user',${userId},${tokenBudget > 0n ? tokenBudget : null},
                  (SELECT s.id FROM thread_provider_switches s WHERE s.id=t.provider_binding_id AND NOT (${goalTargetAdmitted(sql)}))
                  FROM threads t WHERE t.id=${threadId}`;

              return yield* goal(id);
            }),
          ),
        setStatus: (goalId, status) =>
          sql`
            UPDATE goals SET status = ${status}, resume_after_module_enable = FALSE,
                             last_reason=CASE WHEN ${status}='active' AND last_reason IN (${NO_GOAL_BUDGET},${NO_NATIVE_GOAL},${GOAL_ADJUSTMENT_FAILED}) THEN NULL ELSE last_reason END, updated_at = ${databaseNow(sql)}, error = NULL, error_at = NULL,
                             finished_at = CASE WHEN ${status} IN ('achieved', 'cancelled') THEN coalesce(finished_at, ${databaseNow(sql)}) ELSE NULL END
             WHERE id = ${goalId}`.pipe(Effect.flatMap(() => goal(goalId))),
        commandFailed: (goalId, error) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const current = yield* goal(goalId);

              const thread = (yield* sql<{
                provider: string;
              }>`SELECT provider FROM threads WHERE id = ${current.thread_id}`)[0];

              const target =
                thread?.provider === "claude" || thread?.provider === "codex"
                  ? goalStatusAfterFailure(thread.provider, current.native_status ?? "")
                  : "blocked";

              const other = yield* sql`
                SELECT 1 FROM goals WHERE thread_id = ${current.thread_id} AND id <> ${goalId} AND status NOT IN ('achieved', 'cancelled')`;

              const status = isFinished(target) || other.length === 0 ? target : current.status;
              yield* sql`
                UPDATE goals SET status = ${status}, error = ${error}, error_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)},
                                 finished_at = CASE WHEN ${status} IN ('achieved', 'cancelled') THEN coalesce(finished_at, ${databaseNow(sql)}) ELSE NULL END
                 WHERE id = ${goalId}
                   AND NOT resume_after_module_enable AND provider_resume_switch_id IS NULL AND (status <> 'paused' OR (last_reason IS DISTINCT FROM 'thread closed' AND last_reason IS DISTINCT FROM ${GOAL_ADJUSTMENT_FAILED}))`;

              return yield* goal(goalId);
            }),
          ),
        turnFailed: (turnId, error) =>
          sql<GoalRow>`
            WITH failed AS (
              SELECT u.goal_id,t.provider_binding_id,g.status='active' AND g.native_status IS NULL
                AND EXISTS (SELECT 1 FROM goal_provider_usage b WHERE b.goal_id=g.id AND b.binding_id<>CAST(t.provider_binding_id AS TEXT))
                AS restoring FROM turns u JOIN goals g ON g.id=u.goal_id JOIN threads t ON t.id=u.thread_id
                WHERE u.id=${turnId} AND NOT EXISTS (SELECT 1 FROM thread_provider_switches s
                  WHERE s.thread_id=t.id AND s.state='completed' AND (u.first_seq<=s.through_seq OR (u.first_seq IS NULL
                    AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id=u.id AND c.kind='startTurn' AND c.created_at<s.created_at))))
            )
            UPDATE goals AS g SET error=${error},error_at=${databaseNow(sql)},updated_at=${databaseNow(sql)},
              status=CASE WHEN f.restoring THEN 'blocked' ELSE g.status END,
              provider_resume_switch_id=CASE WHEN f.restoring THEN f.provider_binding_id ELSE g.provider_resume_switch_id END
              FROM failed f WHERE g.id=f.goal_id RETURNING ${isSqlite(sql) ? sql`*` : sql`g.*`}`.pipe(
            goalRows(sql),
            Effect.map((rows) => rows[0]),
          ),
        commandSucceeded: (goalId) =>
          sql<GoalRow>`
            UPDATE goals SET error = NULL, error_at = NULL, updated_at = ${databaseNow(sql)} WHERE id = ${goalId} AND error IS NOT NULL
              AND provider_resume_switch_id IS NULL AND last_reason IS DISTINCT FROM ${GOAL_ADJUSTMENT_FAILED}
            RETURNING *`.pipe(
            goalRows(sql),
            Effect.map((rows) => rows[0]),
          ),
        enqueueGoalTurn: ({ threadId, goalId, text, turnId }) =>
          insertTurn(
            sql,
            sql`
            INSERT INTO turns (id, thread_id, ordinal, trigger, goal_id, input)
            SELECT ${turnId ?? Bun.randomUUIDv7()}, ${threadId}, coalesce(max(ordinal), 0) + 1, 'goal', ${goalId}, ${JSON.stringify({ text })}
              FROM turns WHERE thread_id = ${threadId}`,
          ).pipe(Effect.map((rows) => rows[0]!)),
      });

      return queryMethods("goals.store", store);
    }),
  );
}
