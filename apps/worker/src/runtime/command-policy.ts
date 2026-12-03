import type { Command } from "@canopy/contracts";
import { Journal } from "../journal/index.ts";
import type { WorkerHostOptions } from "./host-types.ts";

export const ADMISSIONS: ReadonlySet<Command["kind"]["case"]> = new Set([
  "prepareThreadProvider",
  "startTurn",
  "createThread",
  "generateText",
  "setGoal",
  "runBotTurn",
  "rewindThread",
]);

export function admittedThread({ kind }: Command) {
  switch (kind.case) {
    case "createThread":
    case "setGoal":
    case "startTurn":
      return kind.value.thread?.threadId;
    case "prepareThreadProvider":
      return kind.value.target?.threadId;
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
    !NOT_REMEMBERED.has(command.kind.case) ||
    (command.kind.case === "createWorktree" &&
      (command.kind.value.agentRequested ||
        command.commandId.startsWith("schedule-worktree/") ||
        command.commandId.startsWith("worktree-continuation/")))
  );
}

export function recordedResult(command: Command, runtime: WorkerHostOptions["runtime"]) {
  if (
    command.kind.case === "previewLocalSkill" ||
    command.kind.case === "projectAgentRoles" ||
    command.kind.case === "remoteDevice" ||
    command.kind.case === "deviceArtifact" ||
    ACP_REGISTRY_REQUESTS.has(command.kind.case)
  )
    return;

  return runtime.runPromise(Journal.use((journal) => journal.commandResult(command.commandId)));
}
