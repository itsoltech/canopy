import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { GoalRow } from "./goals.ts";
import { GOAL_ADJUSTMENT_FAILED } from "./goal-provider-switch.ts";

/** A Codex installation or budget control, or the single Claude evaluator turn. */
export function finishedGoalControl(sql: SqlClient.SqlClient) {
  return sql`SELECT g.id,b.binding_id,b.control_id,t.provider,g.native_status,c.payload,c.status AS command_status,
      u.status AS turn_status,coalesce(u.error,u.interrupt_reason,c.result->>'errorMessage') AS reason
    FROM goals g JOIN goal_provider_usage b ON b.goal_id=g.id AND b.control_id IS NOT NULL
    LEFT JOIN worker_commands c ON c.id=b.control_id AND c.thread_id=g.thread_id AND c.kind='setGoal'
    LEFT JOIN turns u ON u.id=b.control_id AND u.thread_id=g.thread_id AND u.goal_id=g.id
    WHERE g.thread_id=t.id AND b.binding_id=t.provider_binding_id::text AND g.provider_resume_switch_id IS NULL
      AND g.status NOT IN ('achieved','cancelled')
      AND ((t.provider='codex' AND (c.id IS NULL OR c.status IN ('expired','failed','completed') OR c.expires_at<=now()))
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
    provider_resume_switch_id=CASE WHEN ${install} THEN ${bindingId}::uuid ELSE NULL END,
    last_reason=${install ? reason : GOAL_ADJUSTMENT_FAILED},error=${reason},error_at=now(),updated_at=now()
    WHERE id=${goalId}::uuid AND status NOT IN ('achieved','cancelled') RETURNING *`;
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
    }>`SELECT receipt.* FROM threads t CROSS JOIN LATERAL (${finishedGoalControl(sql)}) receipt WHERE t.id=${threadId}::uuid`;

    if (!control) return;
    yield* sql`UPDATE goal_provider_usage SET control_id=NULL WHERE goal_id=${control.id}::uuid AND binding_id=${control.binding_id}`;

    if (control.command_status === "completed" || control.turn_status === "completed")
      return { settled: true } as const;
    yield* sql`UPDATE worker_commands SET status='expired',completed_at=now() WHERE id=${control.control_id}::uuid
      AND status IN ('pending','delivered') AND expires_at<=now()`;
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
