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
import { BOT_MASCOT_REFERENCE_IMAGE } from "@canopy/domain/bot-mascot";
import { gatewayRpcMethods } from "../api/gateway-rpc-policy.ts";
import {
  GITHUB_AGENT_ACCESS,
  BOT_MASCOT_GENERATION,
  PROJECT_CONNECTOR_ACCESS,
  ISSUE_SEARCH,
  PROJECT_ROLE_CATALOG,
  moduleListV2Capability,
} from "./capabilities.ts";
import {
  GITHUB_ACCOUNTS,
  GITHUB_PR,
  OWNER_ISSUE_LIST_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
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
  if (isMessage(request, ui.WatchAgentPreviewRequestSchema) && request.browserHandoffId)
    throw new ConnectError("Take control on the thread’s home gateway.", Code.FailedPrecondition);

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

  if (method.name === "ListIssues") return moduleListV2Capability(request) ?? OWNER_ISSUE_LIST_CAPABILITY;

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

  if (method.name === "ListProjectPullRequests" || method.name === "ResolveProjectPullRequest")
    return moduleListV2Capability(request) ?? PROJECT_PR_LIST_CAPABILITY;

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

  if (method.name === "GenerateBotMascot")
    return linkedMessage(bots.GenerateBotMascotRequestSchema, request).referenceImage !== undefined
      ? BOT_MASCOT_REFERENCE_IMAGE
      : BOT_MASCOT_GENERATION;

  return BOT_METHODS.has(method.name) ? REMOTE_BOTS : undefined;
}

/** GatewayService and the explicitly shared operations of the internal link services. */
export const SERVED = new Set([
  ...[...gatewayRpcMethods].flatMap(([method, policy]) => (policy.acceptLinked ? [method.name] : [])),
  "GetUsageBuckets",
  "ReadDiagnosticsSnapshot",
  "CollectHomeDiagnosticsLogs",
  "ResetDiagnosticsCounters",
  "ControlHomeDiagnosticsTrace",
  "ExportHomeDiagnosticsTrace",
  "WatchThreadMirror",
  "AckThreadRange",
  "GetThreadRange",
  "WatchConfig",
  "GetConfigBlob",
  "WatchBotMirror",
  "CallAgentBus",
  "PrepareMove",
  "DecideMove",
  "MoveOutcome",
  "InspectMove",
  "TransferMoveFiles",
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
export const WORKER_SETTINGS = new Set(
  [...gatewayRpcMethods].flatMap(([method, policy]) => (policy.routing === "workerSetting" ? [method.name] : [])),
);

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
  "ListBotDelegatedThreads",
  "ListBotRoutineRuns",
  "SetBotRoutineEnabled",
  "DeleteBotRoutine",
  "SetBotTriggerEnabled",
  "DeleteBotTrigger",
  "CancelBotReminder",
  "WatchBotMirror",
  "GetBotProviderInstances",
]);
