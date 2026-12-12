import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import type { GatewayCore } from "../core/core.ts";
import { coreState, TTL } from "../core/core-context.ts";
import { coreDeliver } from "../core/core-commands.ts";
import { coreBroadcastTurn } from "../core/core-broadcast.ts";
import {
  hasUpdateInterrupts,
  settleUpdateInterrupts,
  interruptWorkerUpdate,
} from "../store/worker-update-interrupt.ts";
import { versionAhead } from "./versions.ts";

export async function forceWorkerUpdate(core: GatewayCore, request: ui.ManageUpdatesRequest) {
  await core.updates.assertAdmin();
  core.updates.assertControlReady();
  const { workerId, workerUpdateCommandId } = request;

  if (
    !request.confirmRestart ||
    !workerId ||
    !workerUpdateCommandId ||
    request.nodeId ||
    request.force ||
    request.allowDowngrade
  )
    throw new ConnectError("Confirm the interruption for one waiting worker update.", Code.InvalidArgument);

  const { actions, options } = core[coreState];

  const commands = await actions.transaction(async () => {
    const link = core.updates.service.connections.get(workerId);

    if (
      !link ||
      !core.online.has(workerId) ||
      !versionAhead(core.updates.version, link.hello.version) ||
      options.relocation?.draining
    )
      return;

    return actions.run(
      interruptWorkerUpdate(
        options.userId,
        workerId,
        workerUpdateCommandId,
        link.hello.version,
        core.updates.version,
        TTL.interruptTurn,
      ),
    );
  });

  if (!commands)
    throw new ConnectError(
      "This worker update is no longer waiting for confirmation. Check its status.",
      Code.FailedPrecondition,
    );

  for (const { workerId: target, command } of commands) void coreDeliver(core, target, command);
  core.feeds.updatesChanged();
}

export async function resumeUpdatedThreads(core: GatewayCore) {
  const { actions, options } = core[coreState];

  if (!(await actions.run(hasUpdateInterrupts(options.userId)))) return;
  const queued = await actions.transaction(() => actions.run(settleUpdateInterrupts(options.userId, core.online)));

  for (const { threadId, turnId } of queued) {
    await coreBroadcastTurn(core, threadId, turnId);
    await core.pump(threadId);
  }
}
