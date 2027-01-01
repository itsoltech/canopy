import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { PROCESS_WATCHDOGS_CAPABILITY } from "@canopy/domain/release/protocol";
import { afterDatabaseCommit } from "../database-runner.ts";
import { coreBroadcastTurn, coreLog } from "./core-broadcast.ts";
import { coreState, type GatewayCoreOptions } from "./core-context.ts";
import { coreSendSteer } from "./core-messages.ts";
import type { GatewayCore } from "./core.ts";
import { ProcessWatchdogs } from "./process-watchdogs.ts";

export function createCoreWatchdogs(core: GatewayCore, options: GatewayCoreOptions): ProcessWatchdogs {
  return new ProcessWatchdogs({
    owner: options.userId,
    run: (effect) => core[coreState].actions.run(effect),
    pump: (threadId) => core.pump(threadId),
    queued: async (threadId, turn) => {
      await coreBroadcastTurn(core, threadId, turn.id);
      await core.pump(threadId);
    },
    steered: (steerId) => coreSendSteer(core, steerId),
    publish: (threadId, watchdog) => {
      core.hub.publishThread(
        threadId,
        create(ui.ThreadUpdateSchema, { change: { case: "watchdog", value: watchdog } }),
      );
    },
    workerSupportsWatchdogs: (workerId) => {
      const connection = core.link.connections.get(workerId);

      return !!connection?.isOpen && connection.hello.capabilities.includes(PROCESS_WATCHDOGS_CAPABILITY);
    },
    sendWorkerCommand: async (workerId, kind, timeoutMs, commandId) => {
      const connection = core.link.connections.get(workerId);

      if (!connection?.isOpen) throw new Error("worker is offline");

      return connection.sendCommand(kind, timeoutMs, commandId);
    },
    log: (message) => coreLog(core, message),
    afterCommit: (start) => afterDatabaseCommit(options.runtime, start),
  });
}
