import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, GoalDirective, type Command, type ThreadSpec } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { commandEnqueue } from "./outbox.ts";
import type { ThreadRow } from "./rows.ts";
import { databaseNow, isSqlite } from "./storage-sql.ts";
import { threadRows } from "./thread-record.ts";
import { threadHeader } from "./thread-select.ts";
import { threadSpec } from "./threads-store.ts";

export const GOAL_COMMAND_TTL_SECONDS = 3600;

export function codexGoalCommand(
  thread: ThreadSpec,
  goalId: string,
  directive: GoalDirective,
  objective: string,
  nativeTokenBudget: bigint,
  resetForProviderSwitch = false,
) {
  return {
    case: "setGoal",
    value: {
      threadId: thread.threadId,
      goalId,
      objective,
      directive,
      nativeTokenBudget,
      resetForProviderSwitch,
      thread,
    },
  } as const;
}

// Older gateways could commit SetGoal alongside CreateThread. Keep its delivery identity across an upgrade.
function pendingInitialGoal(sql: SqlClient.SqlClient, threadId: string, workerId: string, goalId: string | undefined) {
  return Effect.gen(function* () {
    const pending = yield* sql<{ id: string; payload: Uint8Array }>`
      SELECT id,payload FROM worker_commands WHERE thread_id=${threadId} AND worker_id=${workerId} AND kind='setGoal'
        AND status IN ('pending','delivered') AND expires_at>${databaseNow(sql)}
      ORDER BY created_at DESC,id DESC`;

    let current: Command | undefined;

    for (const row of pending) {
      const command = fromBinary(CommandSchema, row.payload);
      const { kind } = command;

      if (kind.case !== "setGoal" || kind.value.thread?.providerThreadId) continue;

      if (!current && kind.value.goalId === goalId && kind.value.directive === GoalDirective.RUN) {
        command.commandId = row.id;
        current = command;
      } else {
        yield* sql`UPDATE worker_commands SET status='expired',completed_at=${databaseNow(sql)}
          WHERE id=${row.id} AND status IN ('pending','delivered')`;
      }
    }

    return current;
  });
}

// SetGoal and ingest both lock the thread. Only the first session assignment consumes the pending user decision.
export function enqueueInitialGoal(sql: SqlClient.SqlClient, threadId: string, workerId: string) {
  return Effect.gen(function* () {
    const [goal] = yield* sql<{ id: string; objective: string; budget: string }>`
      SELECT id, objective, CAST(coalesce(token_budget,0) AS TEXT) AS budget FROM goals
      WHERE thread_id=${threadId} AND status NOT IN ('achieved','cancelled') AND status='active'
        AND created_by='user' AND native_status IS NULL AND provider_resume_switch_id IS NULL`;

    const pending = yield* pendingInitialGoal(sql, threadId, workerId, goal?.id);

    if (!goal || pending) return pending;

    const [row] = yield* sql<ThreadRow>`${threadHeader(sql)} WHERE t.id=${threadId}
      AND t.archived_at IS NULL AND t.deleted_at IS NULL`.pipe(threadRows(sql));

    if (!row?.provider_thread_id || row.settings.sandboxProfile) return;
    const spec = threadSpec(row, isSqlite(sql));

    return yield* commandEnqueue(sql)({
      threadId,
      workerId,
      ttlSeconds: GOAL_COMMAND_TTL_SECONDS,
      command: { kind: codexGoalCommand(spec, goal.id, GoalDirective.RUN, goal.objective, BigInt(goal.budget)) },
    });
  });
}

export function failInitialGoal(threadId: string, reason: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql`
    UPDATE goals SET status='blocked', error=${reason}, error_at=${databaseNow(sql)}, updated_at=${databaseNow(sql)}
    WHERE thread_id=${threadId} AND status NOT IN ('achieved','cancelled') AND status='active' AND created_by='user' AND native_status IS NULL
      AND provider_resume_switch_id IS NULL AND EXISTS (SELECT 1 FROM threads WHERE id=${threadId}
        AND provider='codex' AND provider_thread_id IS NULL AND archived_at IS NULL AND deleted_at IS NULL)
    `,
  );
}
