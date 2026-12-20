import { revokeDesktopInput } from "./automation-leases.ts";
import { AgentTools } from "./agent-tools.ts";
import { getRemoteDevices } from "./remote-devices.ts";
import { coreBroadcastWorkers } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";
import { coreState, type GatewayCoreOptions } from "./core-context.ts";

export const createCoreAgentTools = (core: GatewayCore, options: GatewayCoreOptions) =>
  new AgentTools({
    run: (effect) => core[coreState].actions.run(effect),
    userId: options.userId,
    instanceId: options.instanceId,
    link: core.link,
    checks: core.cli.checks,
    toolRevoked: (workerId, tool) => core.hub.previewSources.revoke(workerId, tool),
    desktopRevoked: (workerId, lockedOnly) => revokeDesktopInput(core, core.link.connections.get(workerId), lockedOnly),
    deviceGrantChanged: (workerId) => getRemoteDevices(core).invalidateWorker(workerId),
    changed: (workerId) => coreBroadcastWorkers(core, "status", workerId),
  });
