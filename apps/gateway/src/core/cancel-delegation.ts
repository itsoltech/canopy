import { stopDelegation, type DelegationStopResult } from "../bots/cancel-delegation.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import { coreBroadcastTurn } from "./core-broadcast.ts";
import { coreDispatch } from "./core-commands.ts";
import { coreState, TTL } from "./core-context.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import type { GatewayCore } from "./core.ts";

/** Commit the command, dismissed questions and the tool receipt together. */
export function cancelDelegation(core: GatewayCore, turn: BotTurn, call: StoredCall): Promise<DelegationStopResult> {
  const { actions, options } = core[coreState];

  return actions.action<DelegationStopResult>(
    turn,
    call,
    async () => {
      const { threadId, turnId, workerId, dispatch, queued, interactions, handoff } = await actions.run(
        stopDelegation(options.userId, turn, call),
      );

      if (dispatch)
        await coreDispatch(
          core,
          workerId,
          { commandId: call.id, kind: { case: "interruptTurn", value: { threadId, turnId } } },
          { threadId, turnId, ttlSeconds: TTL.interruptTurn },
        );

      actions.defer(async () => {
        for (const interaction of interactions) await corePublishInteraction(core, interaction);

        if (queued) {
          await coreBroadcastTurn(core, threadId, turnId, "finished");
          await core.pump(threadId);
        }
      });

      return { status: dispatch ? "interrupt_requested" : "cancelled", handoff_cancelled: handoff };
    },
    options.userId,
  );
}
