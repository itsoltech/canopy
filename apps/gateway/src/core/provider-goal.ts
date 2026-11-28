import { GoalDirective } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore, type GoalRow } from "../store/index.ts";
import { GOAL_BUDGET_USED, providerBudgetAdjustment, providerGoalReady } from "../store/goal-provider-switch.ts";
import { settleGoalControl } from "../store/goal-provider-control.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { coreState } from "./core-context.ts";
import { coreBroadcastGoal, coreGoalToHarness } from "./core-goals.ts";
import type { GatewayCore } from "./core.ts";

/** Claim once, after a target turn has received the handoff. The claim and command/Claude turn share a transaction. */
export async function resumeProviderGoal(core: GatewayCore, threadId: string) {
  const { actions, options } = core[coreState];
  await actions.transaction(async () => {
    const claim = await actions.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        if (!(yield* lockedOwnerModule(sql, options.userId, "threads"))) return;

        const [owned] =
          yield* sql`SELECT id FROM threads WHERE id=${threadId}::uuid AND owner_user_id=${options.userId}::uuid
        AND deleted_at IS NULL AND archived_at IS NULL AND rewind_pending_id IS NULL AND transfer_pending_id IS NULL FOR UPDATE`;

        if (!owned) return;
        const store = yield* GatewayStore;

        const control = yield* settleGoalControl(sql, threadId);

        if (control && !("settled" in control)) {
          if (!control.pause) return { noCommand: true } as const;

          return {
            goal: control.goal,
            thread: yield* store.thread(threadId),
            budget: 0n,
            directive: GoalDirective.PAUSE,
            controlId: undefined,
          } as const;
        }

        const controlId = Bun.randomUUIDv7();

        const [adjustment] = yield* sql<{ id: string; cap: bigint; exhausted: boolean }>`
        SELECT lower.* FROM threads t CROSS JOIN LATERAL (${providerBudgetAdjustment(sql)}) lower WHERE t.id=${threadId}::uuid`;

        if (adjustment) {
          const thread = yield* store.thread(threadId);
          yield* sql`UPDATE goal_provider_usage SET native_budget=${adjustment.cap},control_id=${controlId}::uuid
          WHERE goal_id=${adjustment.id}::uuid AND binding_id=${thread.provider_binding_id!}`;

          const [goal] =
            yield* sql<GoalRow>`UPDATE goals SET status=CASE WHEN ${adjustment.exhausted} AND status='active'
          THEN 'budget_limited' ELSE status END,updated_at=now() WHERE id=${adjustment.id}::uuid RETURNING *`;

          return {
            goal: goal!,
            thread,
            budget: BigInt(adjustment.cap),
            controlId,
            directive: GoalDirective.ADJUST_BUDGET,
          } as const;
        }

        const [goal] = yield* sql<GoalRow>`UPDATE goals g SET provider_resume_switch_id=NULL,updated_at=now()
        FROM threads t WHERE t.id=${threadId}::uuid AND g.thread_id=t.id AND g.provider_resume_switch_id=t.provider_binding_id
        AND g.status='active' AND EXISTS (${providerGoalReady(sql)}) RETURNING g.*`;

        if (!goal) return;
        const remaining = BigInt(goal.token_budget ?? 0) - BigInt(goal.tokens_used);

        if (goal.token_budget !== null && remaining <= 0n) {
          yield* sql`UPDATE goals SET status='budget_limited',last_reason=${GOAL_BUDGET_USED} WHERE id=${goal.id}::uuid`;

          return { noCommand: true } as const;
        }

        // A manual retry may be recovering an evaluator that already reported some target usage before it stopped.
        const [bucket] = yield* sql<{ tokens_used: bigint }>`SELECT tokens_used FROM goal_provider_usage
          WHERE goal_id=${goal.id}::uuid AND binding_id=(SELECT provider_binding_id::text FROM threads WHERE id=${threadId}::uuid)`;

        const cap = goal.token_budget === null ? null : remaining + BigInt(bucket?.tokens_used ?? 0);
        yield* sql`INSERT INTO goal_provider_usage(goal_id,binding_id,provider,profile_id,session_id,native_budget,control_id)
        SELECT ${goal.id}::uuid,t.provider_binding_id::text,t.provider,coalesce(t.provider_profile_id,'native'),t.provider_thread_id,
          ${cap},${controlId}::uuid FROM threads t WHERE t.id=${threadId}::uuid
        ON CONFLICT(goal_id,binding_id) DO UPDATE SET native_budget=EXCLUDED.native_budget,control_id=EXCLUDED.control_id`;

        return {
          goal,
          directive: GoalDirective.RUN,
          controlId,
          thread: yield* store.thread(threadId),
          budget: cap ?? 0n,
        } as const;
      }),
    );

    if (!claim) return;

    if (!("noCommand" in claim))
      await coreGoalToHarness(
        core,
        claim.thread,
        claim.goal,
        claim.directive,
        claim.goal.objective,
        claim.budget,
        claim.directive === GoalDirective.RUN,
        claim.controlId,
      );
    actions.defer(() => coreBroadcastGoal(core, threadId));
  });
}
