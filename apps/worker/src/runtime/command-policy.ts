import type { Command } from "@canopy/contracts";
import { WORKER_MEMORY_PRESSURE } from "@canopy/domain";
import { AgentToolRefused } from "../agent-tools/index.ts";
import { workerDiagnostics } from "../diagnostics/worker.ts";
import { Journal } from "../journal/index.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import { CommandError, type CommandResultInit, type WorkerHostOptions } from "./host-types.ts";

/** An older gateway would treat this rejection as final. Leave its outbox command without an ACK. */
function legacyMemoryDefer(kind: Command["kind"], failure: CommandError, link: GatewayLink | undefined): boolean {
  return Boolean(
    link &&
    !link.welcome.retryMemoryPressure &&
    kind.case !== "generateText" &&
    kind.case !== "evaluateResearch" &&
    failure.code === WORKER_MEMORY_PRESSURE,
  );
}

export function failedCommand(command: Command, error: Error, link: GatewayLink | undefined) {
  const { kind } = command;

  const failure =
    error instanceof CommandError
      ? error
      : error instanceof AgentToolRefused
        ? new CommandError(error.code, error.message, false)
        : new CommandError("THREAD_ERROR", error.message, true);

  if (kind.case === "startTurn" && failure.code !== WORKER_MEMORY_PRESSURE)
    workerDiagnostics.turns.finish(kind.value.thread?.threadId ?? "", kind.value.turnId, true);

  if (legacyMemoryDefer(kind, failure, link)) return;

  const result: CommandResultInit = {
    commandId: command.commandId,
    ok: false,
    consumedUsages: failure.consumedUsages,
    errorCode: failure.code,
    errorMessage: failure.message,
  };

  return {
    result,
    remember:
      (kind.case === "generateText" && kind.value.finishCheckDeadlineMs !== undefined) ||
      (failure.final && !NOT_REMEMBERED.has(kind.case)),
  };
}

export function admittedThread({ kind }: Command) {
  switch (kind.case) {
    case "createThread":
    case "setGoal":
    case "startTurn":
      return kind.value.thread?.threadId;
    case "prepareThreadProvider":
      return kind.value.target?.threadId;
    case "creativeEdit":
    case "steerTurn":
      return kind.value.threadId;
    default:
      return undefined;
  }
}

/** Read-only queries: answered again on redelivery instead of being remembered in the journal. */
const QUERIES: ReadonlySet<Command["kind"]["case"]> = new Set([
  "listMentionCatalog",
  "searchFiles",
  "generateText",
  "previewLocalSkill",
]);

/** Registry requests are scoped to the requesting link, including cancellation of an in-flight install. */
const ACP_REGISTRY_REQUESTS: ReadonlySet<Command["kind"]["case"]> = new Set([
  "listAcpRegistryAgents",
  "installAcpRegistryAgent",
  "cancelAcpRegistryRequest",
]);

/** Never redelivered from an outbox (sent directly): not remembered either. */
export const NOT_REMEMBERED: ReadonlySet<Command["kind"]["case"]> = new Set([
  ...QUERIES,
  ...ACP_REGISTRY_REQUESTS,
  "updateTurnPermissions",
  "installCli",
  "installAgentTool",
  "probeAgentTools",
  "runAgentTool",
  "remoteDevice",
  "deviceArtifact",
  "dockerPool",
  "evaluateResearch",
  "startWatchdog",
  "stopWatchdog",
  "getProviderAccounts",
  "startLogin",
  "completeLogin",
  "logoutProvider",
  "readWorkspaceOrigin",
  "readGitPrContext",
  "initRepository",
  "cloneRepository",
  "cancelCloneRepository",
  "workspaceCopy",
  "projectAgentRoles",
  "threadTransfer",
  "botFile",
  "steerBotTurn",
  "getThreadGitStatus",
  "listGitRefs",
  "createWorktree",
  "renameWorktreeBranch",
  "scanWorktrees",
  "failedWorktreeCleanup",
  "revealWorktree",
  "revealPath",
  // Explicit owner actions on one file: answered once, never redelivered.
  "readFile",
  "listThreadDirectory",
  "listThreadDiff",
  "readThreadDiff",
  "getThreadFileHighlight",
  "watchThreadFiles",
  "exportThreadImage",
  "openFile",
  "revealFile",
  "writeFile",
  "creativeEdit",
  "deleteFile",
  "scanImportSources",
  "readImportPage",
  "readImportLibraryItem",
  "skillInstaller",
  // A secret header's value: never written to the journal or remembered for a retry.
  "readImportSecret",
  "adoptImportedSession",
  "removeImportedCopy",
]);

/** Scheduled and agent-requested checkout retries share one request ID, including after a lost acknowledgement. */
export function rememberSuccess(command: Command): boolean {
  return (
    (command.kind.case === "generateText" && command.kind.value.finishCheckDeadlineMs !== undefined) ||
    !NOT_REMEMBERED.has(command.kind.case) ||
    (command.kind.case === "createWorktree" &&
      (command.kind.value.agentRequested ||
        command.commandId.startsWith("schedule-worktree/") ||
        command.commandId.startsWith("worktree-continuation/")))
  );
}

export function linkScoped({ kind }: Command) {
  return (
    kind.case === "remoteDevice" ||
    kind.case === "deviceArtifact" ||
    (kind.case === "runAgentTool" && (kind.value.desktopMcp !== undefined || kind.value.operation === "cancel-desktop"))
  );
}

export function recordedResult(command: Command, runtime: WorkerHostOptions["runtime"]) {
  if (
    command.kind.case === "readFile" ||
    command.kind.case === "creativeEdit" ||
    command.kind.case === "previewLocalSkill" ||
    command.kind.case === "projectAgentRoles" ||
    linkScoped(command) ||
    command.kind.case === "dockerPool" ||
    command.kind.case === "evaluateResearch" ||
    command.kind.case === "startWatchdog" ||
    command.kind.case === "stopWatchdog" ||
    ACP_REGISTRY_REQUESTS.has(command.kind.case)
  )
    return;

  return runtime.runPromise(Journal.use((journal) => journal.commandResult(command.commandId)));
}
