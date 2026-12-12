import { admitRoomCommand } from "../bot-rooms/harness-command.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { Command } from "@canopy/contracts";
import { BotStore } from "../bots/store.ts";
import { GatewayStore } from "../store/store.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** A bot turn command goes only while its turn runs; an unsent trigger command also needs its events current. */
async function botTurnDispatchable(hostContext: GatewayCore, command: Command) {
  const { actions, options } = hostContext[coreState];
  const draining = options.relocation?.draining;
  const requireLease = draining || (command.kind.case === "runBotTurn" && !!command.kind.value.voiceSessionId);

  if (!(await actions.run(BotStore.use((s) => s.harnessDispatchable(command.commandId, requireLease))))) {
    if (!draining)
      await actions.run(
        GatewayStore.use((s) => s.commandDone(command.commandId, false, { errorCode: "TURN_NOT_RUNNING" })),
      );

    return false;
  }

  // Written for a worker that was offline: the trigger's events may have been settled meanwhile. A refusal is
  // recorded with the check.
  const now = hostContext.bots.now();

  return actions.run(BotStore.use((s) => s.triggerDispatchable(command.commandId, now)));
}

/** The WorkerLink stream calls this after queueing and before yielding the command. */
export async function admitBotCommandDelivery(core: GatewayCore, command: Command, connection: WorkerConnection) {
  if (command.kind.case === "runBotTurn" && command.kind.value.room) {
    const { actions, options } = core[coreState];

    if (
      options.relocation?.draining ||
      core.updates.draining ||
      connection.registrationEpoch === undefined ||
      core.link.connections.get(connection.workerId) !== connection ||
      !(await actions.run(
        admitRoomCommand(
          options.userId,
          connection.workerId,
          connection.registrationEpoch,
          connection.hello.journalId,
          command.commandId,
          command.kind.value,
        ),
      ))
    )
      throw new Error("Room assignment expired");

    return;
  }

  const input = command.kind.case === "runBotTurn" ? command.kind.value : undefined;

  const live = () =>
    !input?.voiceSessionId ||
    (core.link.connections.get(connection.workerId) === connection &&
      connection.voiceWatches.has(input.voiceSessionId) &&
      core.bots.voice.live(input.turnId, connection.workerId, input.voiceSessionId));

  if (
    !(await botTurnDispatchable(core, command)) ||
    !live() ||
    !(await core[coreState].actions.run(GatewayStore.use((s) => s.sendPending(command, live)))) ||
    !live()
  )
    throw new Error("Bot command is no longer deliverable");
}
