import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { ThreadRow } from "./rows.ts";

export const NO_NATIVE_GOAL = "This agent cannot run a native goal. Switch to a compatible agent to resume.";
export const NO_GOAL_BUDGET = "Claude goals have no token budget. Switch to Codex to resume this goal.";
export const GOAL_ADJUSTMENT_FAILED = "The agent could not apply the updated token budget. Resume to retry.";
export const GOAL_BUDGET_USED = "The goal has used its token budget.";

export function goalProviderLimit(provider: string, budget: bigint | string | null) {
  if (provider !== "claude" && provider !== "codex") return NO_NATIVE_GOAL;

  if (provider === "claude" && BigInt(budget ?? 0) > 0n) return NO_GOAL_BUDGET;

  return undefined;
}

/** Called with the source thread locked, in the transaction that commits its successor. */
export function switchNativeGoal(
  sql: SqlClient.SqlClient,
  source: ThreadRow,
  target: { id: string; target_provider: string; target_profile_id: string },
  sessionId: string,
) {
  return Effect.gen(function* () {
    // Before the first switch a goal's aggregate was exactly its source harness's high water mark.
    yield* sql`INSERT INTO goal_provider_usage(goal_id,binding_id,provider,profile_id,session_id,tokens_used,time_used_seconds,iterations)
      SELECT g.id,${source.provider_binding_id ?? ""},${source.provider},${source.provider_profile_id || "native"},
        ${source.provider_thread_id ?? ""},g.tokens_used,g.time_used_seconds,g.turns_used
      FROM goals g WHERE g.thread_id=${source.id} AND NOT EXISTS
        (SELECT 1 FROM goal_provider_usage b WHERE b.goal_id=g.id) ON CONFLICT DO NOTHING`;

    if (source.provider_thread_id)
      yield* sql`UPDATE goal_provider_usage AS b SET session_id=${source.provider_thread_id} FROM goals g
        WHERE b.goal_id=g.id AND g.thread_id=${source.id} AND b.binding_id=${source.provider_binding_id ?? ""} AND b.session_id=''`;

    const [goal] = yield* sql<{ id: string; status: string; token_budget: string | null; tokens_used: string }>`SELECT
      id,status,CAST(token_budget AS TEXT) AS token_budget,CAST(tokens_used AS TEXT) AS tokens_used FROM goals WHERE thread_id=${source.id} AND status NOT IN ('achieved','cancelled')
      ${rowLock(sql)}`;

    if (!goal) return;
    const limit = goalProviderLimit(target.target_provider, goal.token_budget);
    const exhausted = goal.token_budget !== null && BigInt(goal.tokens_used) >= BigInt(goal.token_budget);

    const status =
      goal.status === "active" && (exhausted || limit) ? (exhausted ? "budget_limited" : "paused") : goal.status;

    const reason = goal.status === "active" ? (exhausted ? GOAL_BUDGET_USED : limit) : undefined;

    yield* sql`INSERT INTO goal_provider_usage(goal_id,binding_id,provider,profile_id,session_id)
      VALUES(${goal.id},${target.id},${target.target_provider},${target.target_profile_id},${sessionId})`;
    yield* sql`UPDATE goals SET status=${status},native_status=NULL,native_state=NULL,provider_resume_switch_id=${target.id},
      last_reason=coalesce(${reason ?? null},last_reason),updated_at=${databaseNow(sql)} WHERE id=${goal.id}`;
  });
}

export function settleFailedGoalSwitch(sql: SqlClient.SqlClient, threadId: string) {
  return sql`UPDATE goals SET status='paused',last_reason='The provider change stopped the native goal. Resume to continue.',
    updated_at=${databaseNow(sql)} WHERE thread_id=${threadId} AND status='active' AND native_status IN ('paused','cleared')`;
}

export function goalTargetAdmitted(sql: SqlClient.SqlClient) {
  return sql`s.context_delivered AND EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.rewind_id IS NULL
    AND u.status='completed' AND u.first_seq>s.through_seq AND u.provider_session_id=t.provider_thread_id)`;
}

/** The first target turn may have been rejected before admission, including on an empty native handoff. */
export function providerGoalReady(sql: SqlClient.SqlClient) {
  return sql`SELECT 1 FROM goals g JOIN thread_provider_switches s ON g.provider_resume_switch_id=s.id
    WHERE g.thread_id=t.id AND g.status='active' AND s.id=t.provider_binding_id AND ${goalTargetAdmitted(sql)}
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.rewind_id IS NULL AND
        (u.status='running' OR (u.status='queued' AND u.provider_switch IS NOT NULL)))
      AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.kind IN ('setGoal','unloadThread') AND c.expires_at>${databaseNow(sql)}
        AND c.status IN ('pending','delivered'))`;
}

/** Each source high water mark can increase after installation. Tighten the active account's absolute cap in place. */
export function providerBudgetAdjustment(sql: SqlClient.SqlClient, threadId?: string) {
  return sql`SELECT g.id,g.token_budget<=g.tokens_used AS exhausted,
      ${isSqlite(sql) ? sql`max` : sql`greatest`}(0,g.token_budget-g.tokens_used+b.tokens_used) AS cap
    FROM goals g JOIN goal_provider_usage b ON b.goal_id=g.id
    ${threadId === undefined ? sql`` : sql`JOIN threads t ON t.id=${threadId}`}
    WHERE g.thread_id=t.id AND b.binding_id=CAST(t.provider_binding_id AS TEXT) AND t.provider='codex'
      AND g.status IN ('active','paused','usage_limited','blocked') AND g.provider_resume_switch_id IS NULL
      AND g.native_status IS NOT NULL AND g.token_budget IS NOT NULL
      AND b.native_budget>${isSqlite(sql) ? sql`max` : sql`greatest`}(0,g.token_budget-g.tokens_used+b.tokens_used)
      AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.kind IN ('setGoal','unloadThread')
        AND c.status IN ('pending','delivered') AND c.expires_at>${databaseNow(sql)})
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status='queued'
        AND u.provider_switch IS NOT NULL AND u.rewind_id IS NULL)`;
}
