import { canDetachFromSource } from "./thread-starts.ts";
import { storedAdvisor } from "./thread-advisor.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ContextUsageSchema, InteractionKind, PermissionMode, UsageSchema, ui, github } from "@canopy/contracts";
import { storedShellResult } from "./shell-input.ts";
import { fromJson } from "@bufbuild/protobuf";
import { Match, Predicate } from "effect";
import { classifyFailure, safeFailureDetail } from "@canopy/domain";
import { toUiAttachment } from "./attachments.ts";
import { toUiQuote } from "./quotes.ts";
import { mentionsFromJson } from "./mentions.ts";
import { providerOf } from "./instance-config.ts";
import { threadSandbox } from "./thread-sandbox.ts";
import { threadNotice } from "./thread-notice.ts";
import { threadTasks } from "./thread-tasks.ts";
import { toUiChecksNote } from "./pr-check-ui.ts";
import { toUiWatchdogNote } from "./process-watchdog-notes.ts";
import type { InteractionRow, SenderColumns, ThreadRow, TurnRow } from "./rows.ts";
import type { ComposerChoiceColumns } from "./composer-choice-select.ts";

export function toInteraction(row: InteractionRow): ui.Interaction {
  return create(ui.InteractionSchema, {
    requestId: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id ?? "",
    itemId: row.item_id ?? "",
    kind: Match.value(row.kind).pipe(
      Match.when("permission", () => InteractionKind.PERMISSION),
      Match.when("question", () => InteractionKind.QUESTION),
      Match.orElse(() => InteractionKind.ELICITATION),
    ),
    toolName: row.tool_name,
    requestJson: JSON.stringify(row.request),
    status: row.status,
    routedTo: row.routed_to,
    createdAt: timestampFromDate(new Date(row.created_at)),
    asynchronous: row.question_wait === false,
    answerAttachments: row.kind === "question" && Boolean(row.turn_id),
    expiresAt: row.expires_at ? timestampFromDate(new Date(row.expires_at)) : undefined,
  });
}

export function interactionKind(kind: InteractionKind): string {
  return kind === InteractionKind.QUESTION
    ? "question"
    : kind === InteractionKind.ELICITATION
      ? "elicitation"
      : "permission";
}

/** A stored mode (PermissionMode enum name, as in threads.settings); '' or unknown = UNSPECIFIED. */
const permissionModes = new Map(
  Object.entries(PermissionMode).flatMap(([name, mode]) => (Predicate.isNumber(mode) ? [[name, mode] as const] : [])),
);

export function permissionModeOf(name: string | undefined): PermissionMode {
  const mode = permissionModes.get(name ?? "");

  return mode === undefined || mode === PermissionMode.UNSPECIFIED ? PermissionMode.UNSPECIFIED : mode;
}

/** The stored name of a mode; UNSPECIFIED = '' (the thread's default). */
export function permissionModeName(mode: PermissionMode): string {
  return mode === PermissionMode.UNSPECIFIED ? "" : (PermissionMode[mode] ?? "");
}

export function toUiComposerChoices(row: ComposerChoiceColumns): ui.ComposerTurnChoices {
  return create(ui.ComposerTurnChoicesSchema, {
    turnId: row.turn_id,
    createdAt: timestampFromDate(new Date(row.created_at)),
    model: row.model,
    effort: row.effort,
    serviceTier: row.service_tier ?? "",
    permissionMode: permissionModeOf(row.permission_mode),
  });
}

function threadOrigin(row: ThreadRow) {
  return {
    agentId: row.agent_id ?? "",
    createdViaMcp: row.settings.createdViaMcp ?? false,
    spawnedByAgent: row.origin === "agent" || Boolean(row.remote_parent_ref),
    startedAutomatically: row.origin !== "user" || Boolean(row.remote_parent_ref || row.started_automatically),
    autoresearchId: row.autoresearch_id ?? "",
    autoresearchRole: row.autoresearch_role ?? "",
    startedByThreadId: row.started_by_thread_id ?? "",
    detachedFromSource: canDetachFromSource(row) ? row.detached_from_source : undefined,
    startedByBotId: row.started_by_bot_id ?? "",
  };
}

export function toUiThread(row: ThreadRow): ui.Thread {
  const snoozedUntil = row.snoozed_until ? new Date(row.snoozed_until) : undefined;

  const snoozed =
    row.snoozed && !row.archived_at && !row.deleted_at && (!snoozedUntil || snoozedUntil.getTime() > Date.now());

  return create(ui.ThreadSchema, {
    ...(row.context_usage && { contextUsage: fromJson(ContextUsageSchema, row.context_usage) }),
    ...(row.last_user_turn_choices && { lastUserTurnChoices: toUiComposerChoices(row.last_user_turn_choices) }),
    rewindPending: Boolean(row.rewind_pending_id),
    ...(row.newest_pull_request && {
      newestPullRequest: fromJson(github.PullRequestSummarySchema, row.newest_pull_request),
    }),
    pullRequestCount: row.pull_request_count ?? 0,
    pullRequestRevision: BigInt(row.pull_request_revision ?? 0),
    id: row.id,
    agentRole: row.settings.agentRole ?? "",
    preparationRequestId: row.preparation_fingerprint ? (row.creation_request_id ?? "") : "",
    sidebarOrderKey: row.sidebar_order_key ?? "",
    lastReplyAt: row.last_reply_at ? timestampFromDate(new Date(row.last_reply_at)) : undefined,
    projectId: row.project_id,
    kind: row.kind === "side" || row.remote_parent_ref ? ui.ThreadKind.SIDE : ui.ThreadKind.MAIN,
    parentThreadId: row.parent_thread_id ?? (row.remote_parent_kind === "thread" ? (row.remote_parent_ref ?? "") : ""),
    title: row.title,
    titleSource: row.title_source,
    provider: providerOf(row.provider),
    providerProfileId: row.provider_profile_id ?? "",
    providerThreadId: row.provider_thread_id ?? "",
    providerBindingId: row.provider_binding_id ?? "",
    canSwitchProvider: row.can_switch_provider === true,
    pendingProviderSelection: row.pending_provider_selection
      ? {
          provider: providerOf(row.pending_provider_selection.provider),
          providerProfileId: row.pending_provider_selection.profileId,
          model: row.pending_provider_selection.model,
          effort: row.pending_provider_selection.effort,
          serviceTier: row.pending_provider_selection.serviceTier,
        }
      : undefined,
    model: row.settings.model ?? "",
    effort: row.settings.effort ?? "",
    serviceTier: row.settings.serviceTier ?? "",
    advisor: storedAdvisor(row.settings.advisor),
    permissionMode: permissionModeOf(row.settings.permissionMode || "ASK"),
    permissionModeSelected: row.permission_mode_selected,
    permissionModeNote: row.settings.permissionModeNote ?? "",
    workerId: row.worker_id ?? "",
    workspaceId: row.workspace_id ?? "",
    cwd: row.cwd ?? "",
    status: row.status,
    ...threadOrigin(row),
    snoozed: snoozed ?? false,
    ...(snoozed && snoozedUntil && { snoozedUntil: timestampFromDate(snoozedUntil) }),
    scheduleId: row.schedule_id ?? "",
    scheduleName: row.schedule_name ?? "",
    scheduleRun: row.schedule_run ?? 0,
    statusDetail: row.status_detail ?? "",
    lastSeq: BigInt(row.last_seq),
    createdAt: timestampFromDate(new Date(row.created_at)),
    pendingInteractions: Number(row.pending_interactions ?? 0),
    hasPendingRequests: row.has_pending_requests,
    policyPausedTurnId: row.policy_paused_turn_id ?? "",
    turnStarting: row.turn_starting ?? false,
    forkSourceThreadId: row.fork_source_thread_id ?? "",
    forkAfterTurnId: row.fork_after_turn_id ?? "",
    forkAfterTurnOrdinal: row.fork_after_turn_ordinal ?? 0,
    rootThreadId: row.root_thread_id,
    interactionRoute: row.interaction_route,
    ...(row.last_activity_at && { lastActivityAt: timestampFromDate(new Date(row.last_activity_at)) }),
    goalStatus: row.goal_status ?? "",
    backgroundTasks: Number(row.background_tasks ?? 0),
    tasks: threadTasks(row.task_list),
    sandboxProfile: threadSandbox(row),
    runtime: row.runtime,
    lastMessage: row.last_message ?? "",
    ...threadNotice(row),
    markedUnread: row.marked_unread ?? false,
    ...(row.archived_at && {
      archivedAt: {
        ...timestampFromDate(new Date(row.archived_at)),
        ...(row.archived_at_key && { nanos: Number(row.archived_at_key.slice(20, 26)) * 1000 }),
      },
    }),
    autoArchiveOnMerge: row.auto_archive_on_merge ?? undefined,
    archivedBy: row.archived_by ?? "",
    archivedByThreadId: row.archived_by_thread_id ?? "",
    archivedByThreadTitle: row.archived_by_thread_title ?? "",
    ...(row.deleted_at && { deletedAt: timestampFromDate(new Date(row.deleted_at)) }),
    lastTurnStatus: row.last_turn_status ?? "",
    ...(row.worktree && {
      worktree: {
        id: row.worktree.id,
        branch: row.worktree.branch,
        path: row.worktree.path,
        baseRef: row.worktree.base_ref,
        repoRoot: row.worktree.repo_root,
        workerId: row.worktree.worker_id,
        createdAt: timestampFromDate(new Date(row.worktree.created_at)),
        ...(row.worktree.removed_at && { removedAt: timestampFromDate(new Date(row.worktree.removed_at)) }),
        detachedCommit: row.worktree.detached_commit ?? "",
        provisionalBranch: row.worktree.branch_source === "provisional",
        external: row.worktree.external ?? false,
      },
    }),
    ...(row.imported && {
      import: {
        agentCli: row.imported.agent_cli,
        mode: row.imported.mode,
        importedAt: timestampFromDate(new Date(row.imported.imported_at)),
        sourceAgent: row.imported.source_agent ?? "",
        sourceBranch: row.imported.source_branch ?? "",
      },
    }),
    ...(row.checkout_head && {
      checkoutHead: { branch: row.checkout_head.branch, detachedCommit: row.checkout_head.detached_commit },
    }),
  });
}

export function toUiSender(row: SenderColumns, snapshot?: JsonValue): ui.AgentSender | undefined {
  if (snapshot) return fromJson(ui.AgentSenderSchema, snapshot);

  if (!row.source_thread_id || row.source_title == null) return undefined;

  return create(ui.AgentSenderSchema, {
    threadId: row.source_thread_id,
    title: row.source_title,
    provider: providerOf(row.sender_turn_provider ?? row.source_provider),
    providerProfileId: row.sender_turn_profile_id ?? row.source_profile_id ?? "",
    model: row.sender_turn_model ?? row.source_model ?? "",
    effort: row.sender_turn_effort ?? "",
    projectId: row.source_project_id ?? "",
    workerId: row.source_worker_id ?? "",
  });
}

export function toUiTurn(row: TurnRow & { inherited?: boolean }): ui.Turn {
  // Agent-sent input (a task, a message, a report) names its sender; other sources show their own way.
  const sender = row.input?.sender
    ? toUiSender(row, row.input.sender)
    : row.source_kind === "task" ||
        row.source_kind === "message" ||
        row.source_kind === "report" ||
        (row.source_kind === "answer" && row.source_thread_id)
      ? toUiSender(row)
      : undefined;

  const selected = row.provider_switch ?? row.input?.providerSelection;

  return create(ui.TurnSchema, {
    ...(selected && {
      providerSelection: {
        provider: providerOf(selected.provider),
        providerProfileId: selected.profileId,
        model: row.model ?? "",
        effort: row.effort ?? "",
        serviceTier: row.service_tier ?? "",
      },
    }),
    rewindId: row.inherited ? "" : (row.rewind_id ?? ""),
    id: row.id,
    ordinal: row.ordinal,
    ...(row.first_item_seq !== undefined && { firstItemSeq: BigInt(row.first_item_seq ?? 0) }),
    status: row.status,
    trigger: row.trigger,
    dispatched: row.dispatched ?? false,
    inputText: row.trigger === "advisor_review" ? "" : (row.input?.text ?? ""),
    shellCommand: row.input?.shellCommand,
    shellResult: storedShellResult(row.input?.shellResult),
    error: safeFailureDetail(row.error ?? ""),
    interruptReason: row.status === "interrupted" ? (row.interrupt_reason ?? "") : "",
    errorSource: row.status === "failed" ? (row.error_source ?? "") : "",
    errorCode: row.status === "failed" ? (row.error_code ?? "") : "",
    errorClass: row.status === "failed" ? classifyFailure(row.error ?? "", row.error_code ?? "") : "",
    interruptSource: row.status === "interrupted" ? (row.interrupt_source ?? "") : "",
    queuedAt: timestampFromDate(new Date(row.queued_at)),
    ...(row.started_at && { startedAt: timestampFromDate(new Date(row.started_at)) }),
    ...(row.completed_at && { completedAt: timestampFromDate(new Date(row.completed_at)) }),
    ...(row.usage && { usage: fromJson(UsageSchema, row.usage) }),
    hops: row.hops ?? 0,
    inherited: row.inherited ?? false,
    fromThreadId: row.inherited ? row.thread_id : "",
    messageText: row.input?.message ?? row.input?.text ?? "",
    viaMcp: row.input?.viaMcp ?? false,
    playfulShortcuts: row.input?.playfulShortcuts ?? [],
    platformNote: row.input?.note ?? "",
    sourceStatus: row.input?.sourceStatus ?? row.source_status ?? "",
    questionKind: row.question_kind ?? "",
    questionTool: row.question_tool ?? "",
    backgroundItemIds: row.background_item_ids ?? [],
    prChecks: (row.input?.prChecks ?? []).map(toUiChecksNote),
    watchdogs: (row.input?.watchdogs ?? []).map(toUiWatchdogNote),
    botId: sender?.botId || row.bot_id || row.answer_bot_id || "",
    sourceKind: row.input?.sourceKind ?? row.source_kind ?? "",
    sourceThreadId: sender?.threadId || row.source_thread_id || "",
    scheduleId: row.schedule_id ?? "",
    interactionRequestId: row.interaction_request_id ?? "",
    model: row.model ?? "",
    effort: row.effort ?? "",
    serviceTier: row.service_tier ?? "",
    permissionMode: permissionModeOf(row.permission_mode),
    goalId: row.goal_id ?? "",
    attachments: (row.input?.attachments ?? []).map(toUiAttachment),
    withdrawn: row.withdrawn ?? "",
    revision: row.revision ?? 0,
    mentions: mentionsFromJson(row.input?.mentions),
    quotes: (row.input?.quotes ?? []).map(toUiQuote),
    ...(sender && { sender }),
  });
}
