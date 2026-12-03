import type { JsonObject } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Schema } from "effect";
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

function threadView(thread: ui.Thread) {
  return protoFields(ui.ThreadSchema, thread, [
    "id",
    "projectId",
    "workspaceId",
    "workerId",
    "nodeId",
    "title",
    "provider",
    "providerProfileId",
    "model",
    "status",
    "lastTurnStatus",
    "parentThreadId",
    "createdAt",
    "lastActivityAt",
    "lastReplyAt",
    "archivedAt",
    "pendingInteractions",
    "hasPendingRequests",
  ]);
}

function oneThread(result: { thread?: ui.Thread | undefined }) {
  return { thread: result.thread ? threadView(result.thread) : null };
}

function turnView(turn: ui.Turn) {
  return protoFields(ui.TurnSchema, turn, [
    "id",
    "ordinal",
    "status",
    "trigger",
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
  const nextPage: JsonObject = { historyVersion: snapshot.historyVersion };

  if (snapshot.historyBeforeItemId) nextPage["beforeItemId"] = snapshot.historyBeforeItemId;

  if (snapshot.historyBeforeTurnId) nextPage["beforeTurnId"] = snapshot.historyBeforeTurnId;

  return {
    ...oneThread(snapshot),
    turns: snapshot.turns
      .filter((turn) => turn.shellCommand === undefined)
      .map((turn) => ({ ...turnView(turn), ...messagePreview(turn.messageText) })),
    messages: snapshot.items.filter((item) => !shellTurns.has(item.turnId)).flatMap(conversationItem),
    syncing: update.syncing,
    historyReset: snapshot.historyReset,
    nextPage: hasOlderHistory ? nextPage : null,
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
  unaryTool("get_thread", "Get a thread's current metadata and status.", method.getThread, byThread, oneThread, read),
  snapshotTool(
    "read_thread_history",
    "Read a bounded page of conversation text and turn metadata. Start at the latest page and pass nextPage for older history. Long text is marked as truncated. Use IDs to merge overlapping turn metadata.",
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
    "Create a thread on a project's workspace with the selected provider. Supply initialMessage to queue the first task. Canopy applies the workspace and account permission defaults.",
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
      clientRequestId,
    }),
    oneThread,
    idempotentWrite,
  ),
  unaryTool(
    "send_message",
    "Send a task or follow-up to a thread. QUEUE is the default. Use STEER to send guidance to the current turn when supported.",
    method.sendMessage,
    Schema.Struct({
      threadId: identifier,
      text: prompt,
      clientRequestId,
      delivery: optional(Schema.Literals(["MESSAGE_DELIVERY_QUEUE", "MESSAGE_DELIVERY_STEER"])),
    }),
    ({ turn, steer }) => ({
      ...(turn && { turn: turnView(turn) }),
      ...(steer && { steer: protoFields(ui.SteerSchema, steer, ["id", "turnId", "status", "queuedTurnId"]) }),
    }),
    idempotentWrite,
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
    "rename_thread",
    "Set the display title of a thread.",
    method.updateThread,
    Schema.Struct({ threadId: identifier, title: name }),
    oneThread,
    idempotentWrite,
  ),
  unaryTool(
    "set_thread_archived",
    "Archive a thread or restore it to the active list.",
    method.setThreadArchived,
    Schema.Struct({ threadId: identifier, archived: Schema.Boolean }),
    oneThread,
    { destructiveHint: true, idempotentHint: true },
  ),
];
