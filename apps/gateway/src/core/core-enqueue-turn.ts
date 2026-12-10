import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { TurnStore } from "../store/turns-store.ts";
import { toUiTurn } from "../store/index.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreRun } from "./core-broadcast.ts";
import { corePumpQueued } from "./core-work-loop.ts";

/** An idle message and its StartTurn become visible together, including to reconnecting clients. */
export async function coreEnqueueTurn(
  hostContext: GatewayCore,
  input: Parameters<TurnStore["enqueueTurn"]>[0],
): Promise<ui.Turn> {
  hostContext[coreState].pumpAdmissions++;

  try {
    return await hostContext[coreState].actions.transaction(async () => {
      const turn = await coreRun(hostContext, (s) => s.enqueueTurn(input));

      await corePumpQueued(hostContext, input.threadId);

      const ids = [turn.id, ...(turn.reboundTurnIds ?? [])];
      const changed = (await coreRun(hostContext, (s) => s.turnsOf(input.threadId, ids))).map(toUiTurn);

      for (const value of changed) {
        hostContext.hub.publishThread(
          input.threadId,
          create(ui.ThreadUpdateSchema, { change: { case: "turn", value } }),
        );
      }

      return changed.find((value) => value.id === turn.id)!;
    });
  } finally {
    hostContext[coreState].pumpAdmissions--;
  }
}
