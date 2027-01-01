import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";
import { finishedGoalControl } from "./goal-provider-control.ts";
import { providerBudgetAdjustment, providerGoalReady } from "./goal-provider-switch.ts";
import { goalRows, type GoalRow } from "./goals.ts";
import { lockedOwnerModule, ownerModule, lockModuleAdmission } from "./module-access.ts";
import { expiredSwitch } from "./provider-switch-expiry.ts";
import type { ThreadRow } from "./rows.ts";
import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";

export function lockThreadsModule(owner: string) {
  return SqlClient.SqlClient.use((sql) => lockedOwnerModule(sql, owner, "threads"));
}

// Match goals_one_open explicitly so SQLite can seek by thread even with many completed goals.
function pausedModuleGoal(sql: SqlClient.SqlClient) {
  return sql`g.status NOT IN ('achieved','cancelled') AND g.status='paused' AND g.resume_after_module_enable`;
}

export function readQueueAdmission(owner: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{
      provider_thread_id: string | null;
      policy_paused_turn_id: string | null;
      resume_goal: boolean;
      provider_goal: boolean;
      expired_switch: boolean;
    }>`
      SELECT t.provider_thread_id,${isSqlite(sql) ? sql`t.policy_paused_turn_id` : sql`NULL AS policy_paused_turn_id`},
        (EXISTS (${finishedGoalControl(sql)}) OR EXISTS (${providerGoalReady(sql)}) OR EXISTS (${providerBudgetAdjustment(sql)})) AS provider_goal, EXISTS (${expiredSwitch(sql, threadId)}) AS expired_switch, EXISTS (SELECT 1 FROM goals g WHERE g.thread_id = t.id
        AND ${pausedModuleGoal(sql)}) AS resume_goal
      FROM threads t WHERE t.id = ${threadId} AND t.owner_user_id = ${owner}
        AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
        AND ${ownerModule(sql, owner, "threads")}`.pipe(
      queryFamily("queue.read"),
      Effect.map((rows) => rows[0]),
    );
  });
}

export function claimResumedGoal(thread: ThreadRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!(yield* lockedOwnerModule(sql, thread.owner_user_id, "threads"))) return;
    yield* sql`SELECT id FROM threads WHERE id = ${thread.id} ${rowLock(sql)}`;

    const resumed = (yield* sql<GoalRow>`UPDATE goals AS g SET status = 'active', resume_after_module_enable = FALSE,
        updated_at = ${databaseNow(sql)} FROM threads t WHERE t.id = ${thread.id} AND t.id = g.thread_id
        AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
        ${isSqlite(sql) ? sql`AND t.policy_paused_turn_id IS NULL` : sql``} AND t.provider_thread_id IS NOT NULL AND ${pausedModuleGoal(sql)}
        AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id AND c.kind = 'unloadThread'
          AND c.status IN ('pending','delivered'))
        AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'running')
        RETURNING *`.pipe(goalRows(sql)))[0];

    if (!resumed) return;

    const queued =
      thread.provider === "claude" &&
      (yield* sql`SELECT 1 FROM turns WHERE goal_id = ${resumed.id}
        AND trigger = 'goal' AND status = 'queued' LIMIT 1`).length > 0;

    return { resumed, queued };
  });
}

export function resumedThreadIds(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{ id: string }>`
    SELECT t.id FROM threads t WHERE t.owner_user_id = ${owner}
      AND ${ownerModule(sql, owner, "threads")}
      AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.rewind_pending_id IS NULL
      AND (EXISTS (${finishedGoalControl(sql)}) OR EXISTS (${providerBudgetAdjustment(sql)}) OR ((EXISTS (${providerGoalReady(sql)}) OR EXISTS (SELECT 1 FROM goals g WHERE g.thread_id = t.id AND ${pausedModuleGoal(sql)})
        OR EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued')
        OR (t.status = 'creating' AND t.provider_thread_id IS NULL AND EXISTS (SELECT 1 FROM worker_commands c
          WHERE c.thread_id = t.id AND c.kind = 'createThread' AND c.status = 'expired' AND c.result->>'errorCode' = 'MODULE_DISABLED')))
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'running')))`;
  });
}

export function readGenerationState(owner: string, lock: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (lock) yield* lockModuleAdmission(sql, owner);

    const [row] = yield* sql<{ enabled: boolean; version: string }>`
      SELECT ${ownerModule(sql, owner, "threads")} AS enabled, coalesce((SELECT settings->>'threadsDisabledVersion'
        FROM user_settings WHERE user_id = ${owner}), '0') AS version`;

    return { enabled: Boolean(row!.enabled), version: BigInt(row!.version) };
  });
}
