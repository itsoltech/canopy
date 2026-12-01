import { isMessage, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { bots, github, computerLink as link, ui } from "@canopy/contracts";
import {
  BOT_HISTORY_RESET,
  BOT_PROJECT_SCOPE,
  REMOTE_BOTS,
  REMOTE_BOT_COMPOSER,
  REMOTE_THREAD_PANEL,
} from "@canopy/domain/computers";
import { ACP_THREADS_CAPABILITY, PROJECT_AGENT_ROLES_CAPABILITY } from "@canopy/domain/release/protocol";
import { GITHUB_AGENT_ACCESS, PROJECT_CONNECTOR_ACCESS, ISSUE_SEARCH, PROJECT_ROLE_CATALOG } from "./capabilities.ts";
import {
  GITHUB_ACCOUNTS,
  GITHUB_PR,
  GITHUB_COMMENTS,
  GITHUB_REVIEW,
  GITHUB_LIFECYCLE,
  GITHUB_METADATA,
  GITHUB_WRITE,
} from "@canopy/domain/computers";

export const GITHUB_METADATA_METHODS = new Set([
  "GetPullRequestMetadata",
  "UpdatePullRequestDetails",
  "RequestPullRequestReviewers",
  "SetPullRequestAssignees",
  "SetPullRequestLabels",
]);

/** Draft source never crosses an onward-sharing relay, including a malicious relay envelope. */
export const fileHighlightDraft = (method: { name: string }, request: Message): boolean =>
  method.name === "GetThreadFileHighlight" &&
  linkedMessage(ui.ThreadFileHighlightRequestSchema, request).draft !== undefined;

// Project grants and live Device leases currently belong to one gateway.
// Refuse before encoding, since older peers would silently ignore the new fields.
export function requireHomeDeviceAccess(request: Message): void {
  if (
    (isMessage(request, ui.SetAgentToolEnabledRequestSchema) &&
      (request.deviceSharing || request.expectedRevision !== undefined)) ||
    (isMessage(request, ui.WatchAgentPreviewRequestSchema) &&
      (request.remoteDevice || request.deviceWorkerId || request.deviceLeaseId))
  )
    throw new ConnectError("Manage shared devices on their home gateway.", Code.FailedPrecondition);
}

export const GITHUB_LIFECYCLE_METHODS = new Set([
  "GetPullRequestCreateContext",
  "PreparePullRequestDraftContext",
  "CreatePullRequest",
  "SetPullRequestDraft",
  "MergePullRequest",
  "SetPullRequestQueue",
  "SetPullRequestAutoMerge",
  "UpdatePullRequestBranch",
  "SetPullRequestOpen",
]);

export const GITHUB_REVIEW_METHODS = new Set([
  "GetPullRequestReviewDraft",
  "AddPullRequestReviewComment",
  "SubmitPullRequestReview",
  "DiscardPullRequestReview",
  "SetPullRequestReviewThreadResolved",
]);

export const GITHUB_MUTATION_METHODS = new Set([
  "PreparePullRequestMutation",
  "GetPullRequestMutation",
  "CreatePullRequestComment",
  "ReplyPullRequestReviewThread",
  "UpdatePullRequestComment",
  "DeletePullRequestComment",
  "SetPullRequestFileViewed",
]);

export const GITHUB_PR_METHODS = new Set([
  "GetGitHubRepositoryAccount",
  "SetGitHubRepositoryAccount",
  "ListThreadPullRequests",
  "ListRepositoryPullRequests",
  "LinkThreadPullRequest",
  "UnlinkThreadPullRequest",
  "GetPullRequest",
  "GetPullRequestAvatar",
  "GetPullRequestImage",
  "RefreshPullRequest",
  "WatchPullRequest",
  "ListPullRequestTimeline",
  "ListPullRequestReviewThreads",
  "ListPullRequestChecks",
  "ListPullRequestCheckJobs",
  "GetPullRequestJobLog",
  "ListPullRequestCommits",
  "ListPullRequestFiles",
  "GetPullRequestDiff",
  "PreparePullRequestContext",
]);

const AGENT_ACCESS_METHODS = new Set(["GetGitHubAgentAccess", "SetGitHubAgentAccess"]);

export const GITHUB_METHODS = new Set([
  ...AGENT_ACCESS_METHODS,
  "ListGitHubAccounts",
  "GetGitHubUpdateAccount",
  "SetGitHubUpdateAccount",
  "BeginGitHubDeviceAuth",
  "GetGitHubDeviceAuth",
  "CancelGitHubDeviceAuth",
  "DisconnectGitHubAccount",
  "UseGitHubPat",
  "ListGitHubInstallations",
  "ListGitHubRepositories",
]);

export const ACP_REGISTRY_METHODS = new Set(["ListAcpRegistryAgents", "InstallAcpRegistryAgent"]);

const PROJECT_AGENT_ROLE_METHODS = new Set(["GetProjectAgentRoles", "SaveProjectAgentRole", "ImportProjectAgentRole"]);

export function botFeature(method: { name: string }, request: Message): string | undefined {
  if (method.name === "UpdateBot" && linkedMessage(bots.UpdateBotRequestSchema, request).projectScope)
    return BOT_PROJECT_SCOPE;

  if (ACP_REGISTRY_METHODS.has(method.name)) return ACP_THREADS_CAPABILITY;

  if (method.name === "DeleteProjectAgentRole") return PROJECT_ROLE_CATALOG;

  if (PROJECT_AGENT_ROLE_METHODS.has(method.name)) {
    if (isMessage(request, ui.GetProjectAgentRolesRequestSchema))
      return request.projectId || request.slug || request.metadataOnly
        ? PROJECT_ROLE_CATALOG
        : PROJECT_AGENT_ROLES_CAPABILITY;

    const projectScoped =
      (isMessage(request, ui.SaveProjectAgentRoleRequestSchema) ||
        isMessage(request, ui.ImportProjectAgentRoleRequestSchema)) &&
      request.projectId;

    return projectScoped ? PROJECT_ROLE_CATALOG : PROJECT_AGENT_ROLES_CAPABILITY;
  }

  if (method.name === "GetThreadPanel") return REMOTE_THREAD_PANEL;

  if (method.name === "SearchIssues") return ISSUE_SEARCH;

  if (method.name === "SetThreadConnectorGrant") return PROJECT_CONNECTOR_ACCESS;

  if (["RerunPullRequestChecks", "CancelPullRequestCheckRun"].includes(method.name)) return GITHUB_WRITE;

  if (
    method.name === "PreparePullRequestMutation" &&
    ["rerun_checks", "cancel_run"].includes(linkedMessage(github.PullRequestMutationRequestSchema, request).action)
  )
    return GITHUB_WRITE;

  if (GITHUB_METADATA_METHODS.has(method.name)) return GITHUB_METADATA;

  if (GITHUB_LIFECYCLE_METHODS.has(method.name)) return GITHUB_LIFECYCLE;

  if (GITHUB_REVIEW_METHODS.has(method.name)) return GITHUB_REVIEW;

  if (GITHUB_MUTATION_METHODS.has(method.name)) return GITHUB_COMMENTS;

  if (AGENT_ACCESS_METHODS.has(method.name)) return GITHUB_AGENT_ACCESS;

  if (GITHUB_METHODS.has(method.name)) return GITHUB_ACCOUNTS;

  if (GITHUB_PR_METHODS.has(method.name)) return GITHUB_PR;
  const send = method.name === "SendBotMessage" ? linkedMessage(bots.SendBotMessageRequestSchema, request) : undefined;

  if (
    method.name === "GetBotDraft" ||
    method.name === "SaveBotDraft" ||
    (send && (send.attachmentIds.length > 0 || send.draftRevision !== undefined)) ||
    (method.name === "UploadAttachment" && linkedMessage(ui.UploadAttachmentRequestSchema, request).botId)
  )
    return REMOTE_BOT_COMPOSER;

  if (method.name === "SummarizeBotConversation") return BOT_HISTORY_RESET;

  return BOT_METHODS.has(method.name) ? REMOTE_BOTS : undefined;
}

/** Explicit home operations, plus capability-gated internal services.
 * GitHub account DTOs contain no credentials; generic credential and connector administration stays local. */
export const SERVED = new Set([
  ...ACP_REGISTRY_METHODS,
  ...PROJECT_AGENT_ROLE_METHODS,
  "DeleteProjectAgentRole",
  "RerunPullRequestChecks",
  "CancelPullRequestCheckRun",
  ...GITHUB_METADATA_METHODS,
  ...GITHUB_LIFECYCLE_METHODS,
  ...GITHUB_METHODS,
  ...GITHUB_PR_METHODS,
  ...GITHUB_MUTATION_METHODS,
  ...GITHUB_REVIEW_METHODS,
  "GetUsageBuckets",
  "ReadDiagnosticsSnapshot",
  "CollectHomeDiagnosticsLogs",
  "ResetDiagnosticsCounters",
  "ControlHomeDiagnosticsTrace",
  "ExportHomeDiagnosticsTrace",
  "GetOverview",
  "WatchOverview",
  "ListThreads",
  "GetThread",
  "GetComposerDraftDelivery",
  "GetThreadPanel",
  "SetThreadConnectorGrant",
  "WatchThread",
  "CreateThread",
  "CreateThreadWithProgress",
  "ContinueThreadInWorktree",
  "SendMessage",
  "SwitchThreadProvider",
  "PrepareThreadRewind",
  "RewindThread",
  "RestoreThreadRewind",
  "GetThreadRewind",
  "InterruptThread",
  "AnswerInteraction",
  "AnswerThreadSecret",
  "RevokeThreadSecret",
  "UpdateThread",
  "UpdateTurnPermissions",
  "RegenerateTitle",
  "SetGoal",
  "StopBackgroundTask",
  "MarkThreadSeen",
  "SetThreadRead",
  "SetThreadArchived",
  "SetThreadSnooze",
  "DeleteThread",
  "RestoreThread",
  "ListModels",
  "ListDirectory",
  "AddProject",
  "CloneProject",
  "GetWorkspaceCloneSource",
  "GetWorkspaceCopyManifest",
  "WorkspaceCopySource",
  "WorkspaceCopyTarget",
  "UpdateWorkspace",
  "RemoveWorkspace",
  "GetAttachment",
  "UploadAttachment",
  "GetThreadBlob",
  "ListThreadArtifacts",
  "GetVisual",
  "GetThreadSyncContent",
  "ReorderQueuedTurns",
  "EditQueuedTurn",
  "DeleteQueuedTurn",
  "RestoreQueuedTurn",
  "SteerQueuedTurn",
  "ListMentionCatalog",
  "SearchFiles",
  "SearchIssues",
  "ListGitRefs",
  "ListThreadBranches",
  "GetThreadGitStatus",
  "PullThreadOrigin",
  "ListWorkspaceBranches",
  "SwitchWorkspaceBranch",
  "SwitchThreadBranch",
  "ListWorktrees",
  "CleanupWorktrees",
  "RemoveWorktree",
  "CleanUpFailedWorktree",
  "RevealWorktree",
  "ReadThreadFile",
  "ListThreadDirectory",
  "ListThreadDiff",
  "ReadThreadDiff",
  "GetThreadFileHighlight",
  "WatchThreadFiles",
  "WriteThreadFile",
  "DeleteThreadFile",
  "WatchThreadMirror",
  "AckThreadRange",
  "GetThreadRange",
  "WatchConfig",
  "GetConfigBlob",
  "ListBots",
  "CreateBot",
  "GetBot",
  "GetBotDraft",
  "SaveBotDraft",
  "WatchBotConversation",
  "SendBotMessage",
  "SummarizeBotConversation",
  "SetBotMessageReaction",
  "AnswerBotApproval",
  "ListBotApprovalRules",
  "ListThreadApprovals",
  "DeleteBotApprovalRule",
  "UpdateBot",
  "InterruptBot",
  "RetryBot",
  "MarkBotRead",
  "ArchiveBot",
  "UnarchiveBot",
  "DeleteBot",
  "ReadBotExchange",
  "SetBotRoutineEnabled",
  "DeleteBotRoutine",
  "SetBotTriggerEnabled",
  "DeleteBotTrigger",
  "CancelBotReminder",
  "WatchBotMirror",
  "CallAgentBus",
  "GetBotProviderInstances",
  "PrepareMove",
  "DecideMove",
  "MoveOutcome",
  "InspectMove",
  "TransferMoveFiles",
  "RenameWorker",
  "SetInstanceWorker",
  "SetWorkerCliUpdateSettings",
  "SetEnvironmentTags",
  "GetWorktreeSettings",
  "UpdateWorktreeSettings",
  "RefreshProviders",
  "InstallCli",
  "CheckCliUpdates",
  "InstallAgentTool",
  "RefreshAgentTools",
  "RunAgentTool",
  "SetAgentToolEnabled",
  "WatchAgentPreview",
  "AckAgentPreview",
  "SendAgentPreviewInput",
  "ListSchedules",
  "CreateSchedule",
  "UpdateSchedule",
  "SetScheduleStatus",
  "GetInstanceWorker",
  "GetWorkerEnvironment",
  "ArchiveWorkerSkill",
  "PreviewWorkerSkill",
  "SetWorkerEnvironmentOverride",
  "GetComputerUpdates",
  "RequestComputerUpdate",
]);

/** A linked computer's app and its updates (capability remote_app_update): direct links only, never relayed. */
export const UPDATE_METHODS = new Set(["GetComputerUpdates", "RequestComputerUpdate"]);

/**
 * Stage 6 (shared configuration): a worker's settings, changed at its home over a link that carries
 * configuration. Every worker and workspace id must be the home's; both computers audit the edit.
 * SetInstanceWorkers with workers of several computers is split by the caller.
 */
// StartProviderLogin is deliberately absent here and from SERVED: a sign-in replaces the CLI login of that computer,
// so only its own owner starts it on its own gateway, never a linked computer.
export const WORKER_SETTINGS = new Set([
  ...ACP_REGISTRY_METHODS,
  "GetInstanceWorker",
  "GetWorkerEnvironment",
  "ArchiveWorkerSkill",
  "PreviewWorkerSkill",
  "SetWorkerEnvironmentOverride",
  "RenameWorker",
  "SetInstanceWorker",
  "SetWorkerCliUpdateSettings",
  "SetEnvironmentTags",
  "GetWorktreeSettings",
  "UpdateWorktreeSettings",
  "RefreshProviders",
  "InstallCli",
  "CheckCliUpdates",
  "InstallAgentTool",
  "RefreshAgentTools",
  "RunAgentTool",
  "SetAgentToolEnabled",
]);

/** Stage 8: the two sides of a move, direct partners only (never relayed). */
export const MOVE_METHODS = new Set(["PrepareMove", "DecideMove", "MoveOutcome", "InspectMove", "TransferMoveFiles"]);

export const methodNamed = (name: string) =>
  ui.GatewayService.methods.find((m) => m.name === name) ??
  link.ThreadMirrorService.methods.find((m) => m.name === name) ??
  link.LinkedAgentsService.methods.find((m) => m.name === name) ??
  link.ConfigSyncService.methods.find((m) => m.name === name) ??
  link.ComputerMoveService.methods.find((m) => m.name === name) ??
  link.ComputerUpdateService.methods.find((m) => m.name === name) ??
  link.DiagnosticsService.methods.find((m) => m.name === name) ??
  link.UsageService.methods.find((m) => m.name === name);

/** Link messages have already been decoded; verify their descriptor before accessing a concrete message. */
export function linkedMessage<D extends DescMessage>(desc: D, message: Message): MessageShape<D> {
  if (!isMessage(message, desc)) throw new ConnectError("Unexpected linked message type", Code.Internal);

  return message;
}

/** Stage 8: a call named things that moved to another computer. The caller follows the redirect; the items cross relays. */
export class MovedError extends ConnectError {
  constructor(
    readonly items: link.MovedItem[],
    message = `Moved to ${items[0]?.homeName || "another computer"}`,
  ) {
    super(message, Code.FailedPrecondition);
  }
}

/** ConnectError's `instanceof` matches any ConnectError, so moved errors are told apart by their items. */
export const movedItems = (cause: unknown): link.MovedItem[] | undefined =>
  cause instanceof ConnectError &&
  "items" in cause &&
  Array.isArray(cause.items) &&
  cause.items.length &&
  cause.items.every((item): item is link.MovedItem => isMessage(item, link.MovedItemSchema))
    ? cause.items
    : undefined;

export const THREAD_SECRET_METHODS = new Set(["AnswerThreadSecret", "RevokeThreadSecret"]);

export const BOT_METHODS = new Set([
  "ListBots",
  "GetBot",
  "GetBotDraft",
  "SaveBotDraft",
  "WatchBotConversation",
  "SendBotMessage",
  "SummarizeBotConversation",
  "SetBotMessageReaction",
  "AnswerBotApproval",
  "ListBotApprovalRules",
  "DeleteBotApprovalRule",
  "UpdateBot",
  "InterruptBot",
  "RetryBot",
  "MarkBotRead",
  "ArchiveBot",
  "UnarchiveBot",
  "DeleteBot",
  "ReadBotExchange",
  "SetBotRoutineEnabled",
  "DeleteBotRoutine",
  "SetBotTriggerEnabled",
  "DeleteBotTrigger",
  "CancelBotReminder",
  "WatchBotMirror",
  "GetBotProviderInstances",
]);
