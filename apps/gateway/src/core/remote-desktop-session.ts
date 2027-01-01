import type { ThreadSpec } from "@canopy/contracts";
import { REMOTE_DESKTOP_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY } from "@canopy/domain/release/protocol";
import { hasDelegatingBot, type ThreadRow } from "../store/rows.ts";
import { canDelegateWithAgentRole } from "../store/thread-agent-role.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { AutomationRequests, routedAction } from "../remote-devices/requests.ts";

export function remoteDesktopThread(thread: ThreadRow, source?: WorkerConnection) {
  return Boolean(
    source?.hello.capabilities.includes(REMOTE_DESKTOP_CAPABILITY) &&
    thread.runtime === "worker" &&
    !thread.memory_audience &&
    !hasDelegatingBot(thread) &&
    !thread.settings.browserOnly &&
    !thread.settings.vaultGrantId &&
    !thread.settings.sandboxProfile &&
    canDelegateWithAgentRole(thread.settings),
  );
}

export function setRemoteDesktopTools(spec: ThreadSpec, thread: ThreadRow, source?: WorkerConnection) {
  spec.remoteDesktopTools = remoteDesktopThread(thread, source);
  spec.remoteDesktopMcp =
    spec.remoteDesktopTools && source?.hello.capabilities.includes(REMOTE_DESKTOP_MCP_CAPABILITY) === true;
}

const brokers = new WeakMap<GatewayCore, AutomationRequests>();
const observed = new WeakSet<WorkerConnection>();

export function desktopRequests(core: GatewayCore, source: WorkerConnection) {
  const requests =
    brokers.get(core) ??
    new AutomationRequests(
      (call) => routedAction(call, "route_agent_desktop"),
      () => 300_000,
    );

  brokers.set(core, requests);

  if (!observed.has(source)) {
    observed.add(source);
    void source.closed.then(() => requests.invalidate((item) => item.source === source));
  }

  return requests;
}

export function invalidateDesktopThread(core: GatewayCore, threadId: string) {
  brokers.get(core)?.invalidate((item) => item.call.threadId === threadId);
}
