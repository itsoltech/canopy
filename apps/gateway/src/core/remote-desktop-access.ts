import { remoteDesktopThread } from "./remote-desktop-session.ts";
import { AgentTool, type AgentToolCall, type RunAgentTool } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { botDesktopOrigin } from "../bots/desktop-origin.ts";
import { directDesktopStatus } from "../desktop-status.ts";
import { readDesktopScope } from "../remote-devices/access.ts";
import { isStoppedDelegation } from "../store/delegation-stop.ts";
import { REMOTE_DESKTOP_PERMISSION } from "../store/desktop-consent.ts";
import { Invalid } from "../store/errors.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { expirePermission, waitForAutomationApproval } from "./automation-permissions.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export async function desktopTargets(core: GatewayCore, source: WorkerConnection, workerId?: string) {
  const { workers, computers } = await core.linkedAgents.overview("thread-desktop", workerId);

  const targets = workers.flatMap((worker) => {
    if (worker.id === source.workerId || directDesktopStatus(worker, computers) !== "ready") return [];
    const revision = worker.agentTools.find((entry) => entry.tool?.tool === AgentTool.DESKTOP)?.desktopGrantRevision;
    const peer = computers.find((item) => item.nodeId === worker.nodeId);
    const machine = peer?.displayName || peer?.name;
    const label = worker.name.trim() || worker.hostname.trim() || "Computer";
    const name = (machine && machine !== label ? `${machine} · ${label}` : label).replace(/\s+/g, " ").slice(0, 120);

    return revision ? [{ worker_id: worker.id, name, os: worker.os, revision }] : [];
  });

  return targets.map((target) => {
    if (!targets.some((other) => other !== target && other.name === target.name)) return target;
    const { id, node } = splitId(target.worker_id);

    return { ...target, name: `${target.name} (${id.slice(-8)}${node ? " · " + node.slice(0, 6) : ""})` };
  });
}

type Target = Awaited<ReturnType<typeof desktopTargets>>[number];

export function desktopAccess(core: GatewayCore, source: WorkerConnection, call: AgentToolCall, signal: AbortSignal) {
  const { threadId, turnId } = call;
  const { actions: store } = core[coreState];
  let revision: string | undefined;

  return async (publishing = false) => {
    signal.throwIfAborted();
    const thread = await coreRun(core, (store) => store.thread(threadId));

    if (
      !remoteDesktopThread(thread, source) ||
      (await store.run(botDesktopOrigin(turnId))) ||
      (await store.run(isStoppedDelegation(threadId, turnId)))
    )
      throw new Error("Desktop access is unavailable in this turn.");

    const scope = await readDesktopScope(core, call, source, publishing);
    revision ??= scope.moduleRevision;

    if (revision !== scope.moduleRevision) throw new Error("Thread access changed.");
    signal.throwIfAborted();

    return scope.mode === "FULL_AUTO" || scope.mode === "FULL_ACCESS";
  };
}

const actions = new Map([
  ["snapshot", "read controls"],
  ["screenshot", "take a screenshot"],
  ["click", "click a control"],
  ["type", "type text"],
  ["fill", "fill a field"],
  ["press", "press a key"],
  ["open", "open an app"],
  ["close", "close an app"],
]);

function desktopDescription(computer: string, operation: RunAgentTool, single: boolean) {
  const app = operation.app ? ` in “${operation.app}”` : ` (${operation.target})`;
  const action = actions.get(operation.operation);

  const detail =
    operation.operation === "open" || operation.operation === "close"
      ? `${operation.operation} “${operation.app}”`
      : `${action}${app}`;

  const request = `The agent wants to ${detail} on “${computer}”.`;

  return single
    ? request
    : `${request} For this turn, it can read and control all apps on that computer, including signed-in windows.`;
}

// The source connection and the exact running turn own the decision. Never persist or replay it.
const approvals = new WeakMap<WorkerConnection, Map<string, string>>();

export async function approveDesktop(
  core: GatewayCore,
  source: WorkerConnection,
  call: AgentToolCall,
  target: Target,
  operation: RunAgentTool,
  check: ReturnType<typeof desktopAccess>,
) {
  const grants = approvals.get(source) ?? new Map<string, string>();
  approvals.set(source, grants);
  const key = JSON.stringify([call.threadId, target.worker_id]);
  const decision = JSON.stringify([call.turnId, target.revision]);
  const single = !(await check());

  if (single || grants.get(key) !== decision) {
    const permissionId = Bun.randomUUIDv7();

    const description = desktopDescription(target.name, operation, single);

    try {
      const answer = await waitForAutomationApproval(
        core,
        call,
        {
          permissionId,
          toolName: REMOTE_DESKTOP_PERMISSION,
          description,
          input: {
            computer: target.name,
            scope: single ? "once" : "turn",
            worker_id: target.worker_id,
            operation: operation.operation,
            ...(operation.app && { app: operation.app }),
            ...(operation.windowId && { window_id: operation.windowId }),
            ...(operation.target && { target: operation.target }),
          },
        },
        async () => {
          await check();
        },
      );

      if (answer.automatic) throw new Error("An owner decision is required.");
    } finally {
      await expirePermission(core, call, { permissionId });
    }

    if (!single && (await check())) {
      if (grants.size >= 1024) grants.clear();
      grants.set(key, decision);
    }
  }

  return async (publishing = false) => {
    const full = await check(publishing);

    if (!single && (!full || grants.get(key) !== decision))
      throw new Invalid("Desktop access changed. Request access again.");
  };
}
