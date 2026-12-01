import { databaseNow, isSqlite } from "./storage-sql.ts";
import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { goalRows, type GoalRow } from "./goals.ts";
import { GOAL_ADJUSTMENT_FAILED } from "./goal-provider-switch.ts";

/** A Codex installation or budget control, or the single Claude evaluator turn. */
export function finishedGoalControl(sql: SqlClient.SqlClient, threadId?: string) {
  return sql`SELECT g.id,b.binding_id,b.control_id,t.provider,g.native_status,c.payload,c.status AS command_status,
      u.status AS turn_status,coalesce(u.error,u.interrupt_reason,c.result->>'errorMessage') AS reason
    FROM goals g ${threadId === undefined ? sql`` : sql`JOIN threads t ON t.id = g.thread_id AND t.id=${threadId}`} JOIN goal_provider_usage b ON b.goal_id=g.id AND b.control_id IS NOT NULL
    LEFT JOIN worker_commands c ON c.id=b.control_id AND c.thread_id=g.thread_id AND c.kind='setGoal'
    LEFT JOIN turns u ON u.id=b.control_id AND u.thread_id=g.thread_id AND u.goal_id=g.id
    WHERE g.thread_id=t.id AND b.binding_id=CAST(t.provider_binding_id AS TEXT) AND g.provider_resume_switch_id IS NULL
      AND g.status NOT IN ('achieved','cancelled')
      AND ((t.provider='codex' AND (c.id IS NULL OR c.status IN ('expired','failed','completed') OR c.expires_at<=${databaseNow(sql)}))
        OR (t.provider='claude' AND (u.id IS NULL OR u.status IN ('failed','interrupted','completed','cancelled'))))`;
}

export function failGoalControl(
  sql: SqlClient.SqlClient,
  goalId: string,
  bindingId: string,
  install: boolean,
  reason: string,
) {
  return sql<GoalRow>`UPDATE goals SET
    status=CASE WHEN status IN ('paused','budget_limited') THEN status WHEN ${install} THEN 'blocked' ELSE 'paused' END,
    provider_resume_switch_id=CASE WHEN ${install} THEN ${isSqlite(sql) ? sql`${bindingId}` : sql`${bindingId}::uuid`} ELSE NULL END,
    last_reason=${install ? reason : GOAL_ADJUSTMENT_FAILED},error=${reason},error_at=${databaseNow(sql)},updated_at=${databaseNow(sql)}
    WHERE id=${goalId} AND status NOT IN ('achieved','cancelled') RETURNING *`.pipe(goalRows(sql));
}

/** The normal ACK handler also clears the receipt. A restart or expiry must never create a second evaluator. */
export function settleGoalControl(sql: SqlClient.SqlClient, threadId: string) {
  return Effect.gen(function* () {
    const [control] = yield* sql<{
      id: string;
      binding_id: string;
      control_id: string;
      provider: string;
      native_status: string | null;
      payload: Uint8Array | null;
      command_status: string | null;
      turn_status: string | null;
      reason: string | null;
    }>`${finishedGoalControl(sql, threadId)}`;

    if (!control) return;
    yield* sql`UPDATE goal_provider_usage SET control_id=NULL WHERE goal_id=${control.id} AND binding_id=${control.binding_id}`;

    if (control.command_status === "completed" || control.turn_status === "completed")
      return { settled: true } as const;
    yield* sql`UPDATE worker_commands SET status='expired',completed_at=${databaseNow(sql)} WHERE id=${control.control_id}
      AND status IN ('pending','delivered') AND expires_at<=${databaseNow(sql)}`;
    const kind = control.payload && fromBinary(CommandSchema, control.payload).kind;

    const failedInstall =
      kind?.case === "setGoal"
        ? kind.value.resetForProviderSwitch
        : control.provider === "claude" || !control.native_status;

    const reason =
      control.reason || "The worker did not confirm the native goal. Check the saved work before resuming.";

    const [goal] = yield* failGoalControl(sql, control.id, control.binding_id, failedInstall, reason);

    if (!goal) return { settled: true } as const;

    return { pause: control.provider === "codex", goal } as const;
  });
}
