import { AgentTools } from "./agent-tools.ts";
import { getRemoteDevices } from "./remote-devices.ts";
import { coreBroadcastWorkers } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";
import type { GatewayCoreOptions } from "./core-context.ts";

export const createCoreAgentTools = (core: GatewayCore, options: GatewayCoreOptions) =>
  new AgentTools({
    runtime: options.runtime,
    userId: options.userId,
    instanceId: options.instanceId,
    link: core.link,
    deviceGrantChanged: (workerId) => getRemoteDevices(core).invalidateWorker(workerId),
    changed: (workerId) => coreBroadcastWorkers(core, "status", workerId),
  });
