import { claimProviderGoal } from "../store/provider-goal-admission.ts";
import { GoalDirective } from "@canopy/contracts";
import { coreState } from "./core-context.ts";
import { coreBroadcastGoal, coreGoalToHarness } from "./core-goals.ts";
import type { GatewayCore } from "./core.ts";

/** Claim once, after a target turn has received the handoff. The claim and command/Claude turn share a transaction. */
export async function resumeProviderGoal(core: GatewayCore, threadId: string) {
  const { actions, options } = core[coreState];
  await actions.transaction(async () => {
    const claim = await actions.run(claimProviderGoal(options.userId, threadId));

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
