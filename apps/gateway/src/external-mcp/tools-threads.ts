import type { JsonObject } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Schema } from "effect";
import { historyInteractions } from "./tools-interactions.ts";
import {
  ToolInputError,
  byThread,
  clientRequestId,
  idempotentWrite,
  identifier,
  listPage,
  messagePreview,
  name,
  nonBlank,
  optional,
  pageFields,
  permissionMode,
  positiveInt,
  prompt,
  protoFields,
  provider,
  read,
  snapshotTool,
  success,
  unaryTool,
} from "./tools-definition.ts";

const method = ui.GatewayService.method;

const playfulMode = optional(Schema.Boolean).annotate({
  description:
    "Recognize Canopy shortcuts such as orchestrate, zerg it, swarm it, ultrathink and megacook. Defaults to true.",
});

function threadView(thread: ui.Thread) {
  const fields = protoFields(ui.ThreadSchema, thread, [
    "id",
    "projectId",
    "workspaceId",
    "workerId",
    "nodeId",
    "title",
    "provider",
    "providerProfileId",
    "model",
    "permissionMode",
    "permissionModeNote",
    "cwd",
    "status",
    "lastTurnStatus",
    "parentThreadId",
    "createdViaMcp",
    "createdAt",
    "lastActivityAt",
    "lastReplyAt",
    "archivedAt",
    "pendingInteractions",
    "hasPendingRequests",
  ]);

  return {
    ...fields,
    ...(thread.worktree && {
      worktree: protoFields(ui.ThreadWorktreeSchema, thread.worktree, ["id", "path", "branch", "baseRef"]),
    }),
  };
}

function oneThread(result: { thread?: ui.Thread | undefined }) {
  return { thread: result.thread ? threadView(result.thread) : null };
}

function turnView(turn: ui.Turn) {
  return protoFields(ui.TurnSchema, turn, [
    "id",
    "ordinal",
    "permissionMode",
    "status",
    "trigger",
    "viaMcp",
    "queuedAt",
    "startedAt",
    "completedAt",
    "inherited",
    "fromThreadId",
  ]);
}

function conversationItem(item: ui.TimelineItem) {
  const message = item.item;

  if (!message) return [];

  const content = message.content;

  if (content.case !== "userMessage" && content.case !== "agentMessage") return [];

  const view: JsonObject = {
    id: message.itemId,
    turnId: item.turnId,
    role: content.case === "userMessage" ? "user" : "assistant",
    ...protoFields(ui.TimelineItemSchema, item, ["completedAt", "inherited", "fromThreadId"]),
    ...messagePreview(content.value.text, item.contentRef !== undefined),
  };

  if (content.case === "agentMessage" && content.value.phase) view["phase"] = content.value.phase;

  return [view];
}

const historyPage = Schema.Struct({
  historyVersion: identifier,
  beforeTurnId: optional(identifier),
  beforeItemId: optional(identifier),
}).annotate({ description: "Pass nextPage from a previous call for the same thread." });

function historyView(update: ui.ThreadUpdate) {
  if (update.change.case !== "snapshot" || !update.change.value.thread) return;

  const snapshot = update.change.value;
  const hasOlderHistory = snapshot.historyHasMore || snapshot.historyItemsHasMore;
  const shellTurns = new Set(snapshot.turns.filter((turn) => turn.shellCommand !== undefined).map((turn) => turn.id));
  const visible = snapshot.items.filter((item) => !shellTurns.has(item.turnId));
  const history = historyInteractions(visible, update.change.value.thread.id);
  const beforeItemId = history.beforeItemId || snapshot.historyBeforeItemId;
  const nextPage: JsonObject = { historyVersion: snapshot.historyVersion };

  if (beforeItemId) nextPage["beforeItemId"] = beforeItemId;

  if (snapshot.historyBeforeTurnId) nextPage["beforeTurnId"] = snapshot.historyBeforeTurnId;

  return {
    ...oneThread(snapshot),
    turns: snapshot.turns
      .filter((turn) => turn.shellCommand === undefined)
      .map((turn) => ({ ...turnView(turn), ...messagePreview(turn.messageText) })),
    messages: visible.flatMap(conversationItem),
    interactions: history.interactions,
    syncing: update.syncing,
    historyReset: snapshot.historyReset,
    nextPage: hasOlderHistory || history.beforeItemId ? nextPage : null,
  };
}

export const threadTools = [
  unaryTool(
    "list_threads",
    "List existing threads, optionally within a project. Set includeArchived to include archived threads.",
    method.listThreads,
    Schema.Struct({ projectId: optional(identifier), includeArchived: optional(Schema.Boolean), ...pageFields }),
    (result, args) => listPage("threads", result.threads, args, threadView),
    read,
    ({ projectId, includeArchived }) => ({
      ...(projectId && { projectId }),
      ...(includeArchived && { includeArchived }),
    }),
  ),
  unaryTool(
    "search_threads",
    "Search thread titles and return matching threads, most relevant first.",
    method.searchThreads,
    Schema.Struct({ query: optional(nonBlank(256)), limit: optional(positiveInt(50)) }),
    (result) => ({ threads: result.threads.map(threadView) }),
    read,
  ),
  unaryTool(
    "get_thread",
    "Get a thread's current metadata and status. When hasPendingRequests is true, poll list_thread_interactions.",
    method.getThread,
    byThread,
    oneThread,
    read,
  ),
  snapshotTool(
    "read_thread_history",
    "Read a bounded page of conversation text, turn metadata and recorded question or permission cards with their status. Start at the latest page and pass nextPage for older history. Long text is marked as truncated. Use IDs to merge overlapping history. Poll list_thread_interactions for current questions and tool approvals.",
    method.watchThread,
    Schema.Struct({ threadId: identifier, pageSize: optional(positiveInt(20)), page: optional(historyPage) }),
    ({ threadId, pageSize, page }) => {
      if (page && !page.beforeItemId && !page.beforeTurnId)
        throw new ToolInputError("Pass nextPage from a previous history result, including its cursor.");

      return { threadId, sequence: true, pageSize: pageSize ?? 8, ...page };
    },
    historyView,
  ),
  unaryTool(
    "create_thread",
    "Create a thread on a project's workspace with the selected provider. Supply initialMessage to queue the first task. Permissions inherit the project or account default. Canopy prepares the workspace before the first task. Use WORKSPACE_MODE_NEW_WORKTREE to request a new worktree and read its path and branch in the result.",
    method.createThread,
    Schema.Struct({
      projectId: identifier,
      workspaceId: identifier,
      provider,
      providerProfileId: optional(identifier),
      model: optional(nonBlank(256)),
      effort: optional(nonBlank(64)),
      title: optional(name),
      initialMessage: optional(prompt),
      playfulMode,
      workspaceMode: optional(Schema.Literals(["WORKSPACE_MODE_CHECKOUT", "WORKSPACE_MODE_NEW_WORKTREE"])),
      baseRef: optional(nonBlank(256)).annotate({ description: "Starting Git ref for a new worktree." }),
      clientRequestId,
    }),
    oneThread,
    idempotentWrite,
    (args) => ({ playfulMode: true, ...args }),
  ),
  unaryTool(
    "send_message",
    "Send a task or follow-up to a thread. QUEUE is the default. Use STEER to send guidance to the current turn when supported.",
    method.sendMessage,
    Schema.Struct({
      threadId: identifier,
      text: prompt,
      playfulMode,
      clientRequestId,
      delivery: optional(Schema.Literals(["MESSAGE_DELIVERY_QUEUE", "MESSAGE_DELIVERY_STEER"])),
    }),
    ({ turn, steer }) => ({
      ...(turn && { turn: turnView(turn) }),
      ...(steer && { steer: protoFields(ui.SteerSchema, steer, ["id", "turnId", "status", "queuedTurnId", "viaMcp"]) }),
    }),
    idempotentWrite,
    (args) => ({ playfulMode: true, ...args }),
  ),
  unaryTool(
    "interrupt_thread",
    "Request that Canopy stop the active turn in a thread.",
    method.interruptThread,
    byThread,
    success,
    { destructiveHint: true },
  ),
  unaryTool(
    "set_thread_permissions",
    "Set permissions for future turns of a thread. A running turn keeps its mode. Increases are limited by the project or account default and the worker's capabilities. Use read_thread_history to check the mode of a turn.",
    method.setDelegatedThreadPermissions,
    Schema.Struct({ threadId: identifier, permissionMode }),
    oneThread,
    { destructiveHint: true, idempotentHint: true },
  ),
  unaryTool(
    "rename_thread",
    "Set the display title of a thread.",
    method.updateThread,
    Schema.Struct({ threadId: identifier, title: name }),
    oneThread,
    idempotentWrite,
  ),
  unaryTool(
    "set_thread_archived",
    "Archive a thread, its side threads and threads it started on this gateway, or restore them to the active list.",
    method.setThreadArchived,
    Schema.Struct({ threadId: identifier, archived: Schema.Boolean }),
    oneThread,
    { destructiveHint: true, idempotentHint: true },
  ),
];
