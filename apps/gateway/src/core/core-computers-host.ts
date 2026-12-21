import { ConfigIds } from "../api/routed-config.ts";
import { forward } from "../api/routed-home.ts";
import { gather } from "../api/routed-overview.ts";
import type { ComputerDiagnostics, ComputersHost, LinkedAgentsHost } from "../computers/index.ts";
import {
  type DiagnosticsService,
  receiveDiagnosticsInvalidation,
  resetHomeDiagnostics,
  serveHomeLogs,
  serveHomeTrace,
} from "../diagnostics/index.ts";
import { drainSource, newWorktree, removeAttempt } from "../thread-transfers/runner.ts";
import { transferOperation, workerIo } from "../thread-transfers/worker-io.ts";
import { agentStartRequest } from "./agent-thread-start.ts";
import { sharedDelegatedThreads } from "./bot-shared-threads.ts";
import {
  botThreadAudience,
  botThreadAudiences,
  requireThreadAudience,
  triggerListableThreads,
  triggerThreadReads,
} from "./bot-thread-audience.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { createThreadWithAgentTurn } from "./create-thread.ts";
import { withTurnPermissionMutation } from "./turn-permission-state.ts";

/** Linked computers' gateway: narrow core operations, never the core itself (docs/architecture.md). */
export function coreComputersHost(core: GatewayCore): ComputersHost {
  const { options } = core[coreState];

  return {
    role: core.role,
    get actions() {
      return core[coreState].actions;
    },
    relocation: options.relocation,
    diagnostics: coreComputerDiagnostics(core.diagnostics),
    hub: {
      publishOverview: (update) => core.hub.publishOverview(update),
      subscribeOverview: () => core.hub.subscribeOverview(),
    },
    departures: { snapshot: () => core.departures.snapshot() },
    workerCapabilities: (workerId) => core.link.connections.get(workerId)?.hello.capabilities,
    blockTransferWrites: (workerId, cwd) => core.threadTransfers.writes.block(workerId, cwd),
    transferOperation: (workerId, operation, timeoutMs, signal) =>
      transferOperation(core, workerId, operation, timeoutMs, signal),
    workerIo: (source, target, signal) => workerIo(core, source, target, signal),
    drainSource: (workerId, family, signal) => drainSource(core, workerId, family, signal),
    newWorktree: (id, workspace, head, branch, reserve) => newWorktree(core, id, workspace, head, branch, reserve),
    removeAttempt: (workspaceId, attempt) => removeAttempt(core, workspaceId, attempt),
    threadsChanged: (ids) => core.threadsChanged(ids),
    watchThread: (threadId, signal) => core.watchThread(threadId, signal),
    createMovedThread: (request, id, prepare, memoryAudience, native) =>
      core.createMovedThread(request, id, prepare, memoryAudience, native),
    carriesConfig: (node) => ConfigIds.carries(core, node),
  };
}

/** The core's diagnostics service, and the actions it serves to direct partners over a link. */
function coreComputerDiagnostics(diagnostics: DiagnosticsService): ComputerDiagnostics {
  return {
    interceptor: diagnostics.interceptor,
    collector: diagnostics.collector,
    logs: diagnostics.logs,
    get workerDiagnosticsEnabled() {
      return diagnostics.workerDiagnosticsEnabled;
    },
    link: (id, kind) => diagnostics.link(id, kind),
    read: (request) => diagnostics.read(request),
    sync: (node, metric, value) => diagnostics.sync(node, metric, value),
    syncWatch: (node, delta) => diagnostics.syncWatch(node, delta),
    serveTrace: (computers, origin, connection, message, exporting) =>
      serveHomeTrace(diagnostics, computers, origin, connection, message, exporting),
    serveLogs: (computers, origin, connection, message, signal) =>
      serveHomeLogs(diagnostics, computers, origin, connection, message, signal),
    reset: (computers, node, connection, request) =>
      resetHomeDiagnostics(diagnostics, computers, node, connection, request),
    receiveInvalidation: (computers, sender, value) =>
      receiveDiagnosticsInvalidation(diagnostics, computers, sender, value),
  };
}

/** Linked agents' gateway. Permission changes share the core's per-runtime fence (core/turn-permission-state.ts). */
export function coreLinkedAgentsHost(core: GatewayCore): LinkedAgentsHost {
  const { options } = core[coreState];

  return {
    userId: options.userId,
    get computers() {
      return core.computers;
    },
    get bots() {
      return core.bots;
    },
    get worktrees() {
      return core.worktrees;
    },
    overview: (botAutomation) => (botAutomation ? core.agentTools.botOverview(core) : core.overview()),
    getThread: (threadId) => core.getThread(threadId),
    listThreads: (projectId, includeArchived, sidebarOnly, memoryAudiences, delegatedThreads) =>
      core.listThreads(projectId, includeArchived, sidebarOnly, memoryAudiences, delegatedThreads),
    watchThread: (threadId, signal) => core.watchThread(threadId, signal),
    sendMessage: (request, linked) => core.sendMessage(request, linked),
    answerInteraction: (request, linkedBotId) =>
      core.answerInteraction(request, linkedBotId ? { linkedBotId } : undefined),
    interrupt: (threadId) => core.interrupt(threadId),
    setThreadArchived: (threadId, archived) => core.setThreadArchived(threadId, archived, "tree"),
    botThreadAudience: (turn) => botThreadAudience(core, turn),
    botThreadAudiences: (turn, includePriorWakeups) => botThreadAudiences(core, turn, includePriorWakeups),
    requireThreadAudience: (threadId, audiences, writing) => requireThreadAudience(core, threadId, audiences, writing),
    triggerThreadReads: (turn) => triggerThreadReads(core, turn),
    triggerListableThreads: (ids) => triggerListableThreads(core, ids),
    sharedDelegatedThreads: (turn, threadId) => sharedDelegatedThreads(core, turn, threadId),
    withTurnPermissionMutation: (threadId, perform) => withTurnPermissionMutation(options.runtime, threadId, perform),
    agentStartRequest: (args, placement, preferred, permissionMode, callId, origin) =>
      agentStartRequest(core, args, placement, preferred, permissionMode, callId, origin),
    createThreadWithAgentTurn: (input, call) => createThreadWithAgentTurn(core, input, call),
    forward: (node, method, request, signal) => forward(core, node, method, request, signal),
    gather: (name, request, signal) => gather(core, name, request, signal),
  };
}
