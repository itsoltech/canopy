import { failInitialGoal } from "../store/initial-codex-goal.ts";
import { lockThreadRow } from "../store/thread-lock.ts";
import { saveStartFailure } from "../store/start-turn-failure.ts";
import { toJson } from "@bufbuild/protobuf";
import { CommandResultSchema, type Command, type CommandResult } from "@canopy/contracts";
import { coreState, HARNESS_ERROR_CODES } from "./core-context.ts";
import { coreRun } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";
import { publishStoredEvent } from "./core-work-loop.ts";
import { threadDiagnostic } from "./thread-diagnostics.ts";

/** A durable rejection ends the turn and publishes any undelivered review in the same commit. */
async function recordStartFailure(
  core: GatewayCore,
  commandId: string,
  start: Extract<Command["kind"], { case: "startTurn" }>["value"],
  result: CommandResult,
) {
  const threadId = (start.profiledThread?.thread ?? start.thread)?.threadId;

  const recorded = await core[coreState].actions.run(
    saveStartFailure(
      threadId,
      commandId,
      start,
      result,
      HARNESS_ERROR_CODES.has(result.errorCode) ? "harness" : "platform",
    ),
  );

  if (recorded?.failed)
    threadDiagnostic(core, "turn_finished", {
      threadId: recorded.failed.thread_id,
      turnId: start.turnId,
      source: recorded.failed.trigger,
      status: "failed",
    });

  if (recorded?.notice) publishStoredEvent(core, recorded.notice.threadId, recorded.notice);

  return Boolean(recorded);
}

export function recordCommandResult(
  core: GatewayCore,
  command: Command,
  result: CommandResult,
  legacyThrough?: string,
) {
  if (!result.ok && command.kind.case === "startTurn")
    return recordStartFailure(core, command.commandId, command.kind.value, result);

  if (!result.ok && command.kind.case === "createThread") {
    const { thread, profiledThread } = command.kind.value;
    const threadId = (profiledThread?.thread ?? thread)?.threadId;
    const { actions } = core[coreState];

    if (threadId)
      return actions.transaction(async () => {
        await actions.run(lockThreadRow(threadId));

        const recorded = await coreRun(core, (store) =>
          store.commandDone(command.commandId, false, toJson(CommandResultSchema, result)),
        );

        if (!recorded) return false;
        const reason = `${result.errorCode}: ${result.errorMessage || result.errorCode}`;
        await coreRun(core, (store) => store.setThreadStatus(threadId, "failed", reason));
        await actions.run(failInitialGoal(threadId, reason));

        return true;
      });
  }

  return coreRun(core, (store) =>
    store.commandDone(command.commandId, result.ok, toJson(CommandResultSchema, result), legacyThrough),
  );
}
