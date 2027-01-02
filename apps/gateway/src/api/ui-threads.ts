import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, createContextKey, type HandlerContext } from "@connectrpc/connect";
import { type GatewayCore } from "../core/core.ts";
import type { ThreadCreationSource } from "../store/threads-store.ts";
import { guard } from "./ui-errors.ts";
import { actorUserId, ownerActor } from "./actor.ts";
import type { UiHandlers } from "./ui-service.ts";
import { watchLocalThread } from "../core/local-thread-watch.ts";
import { coreState } from "../core/core-context.ts";
import { coreAnswer } from "../core/core-interactions.ts";
import { readRangeContent } from "../computers/range-content-read.ts";
import { watchSequenceThread } from "../core/sequence-thread-watch.ts";
import { watchThreadRequests } from "../core/thread-request-watch.ts";
import { switchThreadProvider } from "../core/core-switch-provider.ts";
import { rewindHandlers } from "./ui-rewinds.ts";

/** Set only by the private MCP transport. The public CreateThread request carries no source. */
export const threadCreationSource = createContextKey<ThreadCreationSource | undefined>(undefined);

const threadResponse = (load: () => Promise<ui.Thread>) =>
  guard(async () => create(ui.GetThreadResponseSchema, { thread: await load() }));

const localWatchRequest = (input: ui.WatchThreadRequest) => ({
  ...input,
  threadId: input.threadId.toLowerCase(),
  syncCursor: input.syncCursor && { ...input.syncCursor, threadId: input.syncCursor.threadId.toLowerCase() },
});

const createThread = (core: GatewayCore, request: ui.CreateThreadRequest, context: HandlerContext) =>
  guard(async () => {
    const source = context.values.get(threadCreationSource);
    const thread = await core.createThread(request, undefined, true, undefined, undefined, source);

    return create(ui.CreateThreadResponseSchema, { thread });
  });

const sendMessage = (core: GatewayCore, request: ui.SendMessageRequest, protocol: string) =>
  guard(async () =>
    create(ui.SendMessageResponseSchema, await core.sendMessage(request, undefined, protocol !== "canopy.link")),
  );

const sendSwitch = (core: GatewayCore, request: ui.SwitchThreadProviderRequest, protocol: string) =>
  guard(async () =>
    create(ui.SendMessageResponseSchema, await switchThreadProvider(core, request, protocol !== "canopy.link")),
  );

const answerInteraction = (core: GatewayCore, request: ui.AnswerInteractionRequest, context: HandlerContext) =>
  guard(async () => {
    const userId = actorUserId(core, context);
    const ownerDecision = ownerActor(core, context) ? "authenticated" : "forwarded";
    const interaction = await coreAnswer(core, { userId, ownerDecision }, request);

    return create(ui.AnswerInteractionResponseSchema, { interaction });
  });

export function threadsHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "listThreads"
  | "listArchivedThreads"
  | "getThread"
  | "reorderThread"
  | "createThread"
  | "switchThreadProvider"
  | "sendMessage"
  | "interruptThread"
  | "answerInteraction"
  | "answerThreadSecret"
  | "revokeThreadSecret"
  | "watchThread"
  | "getThreadSyncContent"
  | "updateThread"
  | "regenerateTitle"
  | "setGoal"
  | "stopBackgroundTask"
  | "cancelWatchdog"
  | "markThreadSeen"
  | "setThreadRead"
  | "setThreadArchived"
  | "setThreadSnooze"
  | "deleteThread"
  | "restoreThread"
  | "prepareThreadRewind"
  | "rewindThread"
  | "restoreThreadRewind"
  | "getThreadRewind"
> {
  return {
    ...rewindHandlers(core),
    reorderThread: (request) => threadResponse(() => core.reorderThread(request)),
    listThreads: (request) =>
      guard(async () =>
        create(ui.ListThreadsResponseSchema, {
          threads: await core.listThreads(request.projectId, request.includeArchived, request.sidebarOnly),
        }),
      ),

    listArchivedThreads: (request) => guard(() => core.listArchivedThreads(request)),

    getThread: (request) => threadResponse(() => core.getThread(request.threadId)),

    createThread: (request, context) => createThread(core, request, context),

    switchThreadProvider: (request, context) => sendSwitch(core, request, context.protocolName),
    sendMessage: (request, context) => sendMessage(core, request, context.protocolName),

    interruptThread: (request) =>
      guard(async () => {
        await core.interrupt(request.threadId, request.expectedTurnId);

        return create(ui.InterruptThreadResponseSchema, {});
      }),

    answerInteraction: (request, context) => answerInteraction(core, request, context),

    // Never log, echo or attach the request/cause to errors from the secret boundary.
    answerThreadSecret: async (request) => {
      try {
        return create(ui.ThreadSecretResponseSchema, { secret: await core.secrets.answer(request) });
      } catch {
        throw new ConnectError("Could not save the secret. Try again.", Code.InvalidArgument);
      }
    },

    revokeThreadSecret: (request) =>
      guard(async () =>
        create(ui.ThreadSecretResponseSchema, { secret: await core.secrets.revoke(request.requestId) }),
      ),

    watchThread: (input, context) => {
      const request = localWatchRequest(input);

      if (request.requestsOnly) return watchThreadRequests(core, request.threadId, context.signal);

      if (request.sequence) return watchSequenceThread(core, request, context.signal);

      return context.protocolName !== "canopy.link"
        ? watchLocalThread(core, request, context.signal)
        : core.watchThread(
            request.threadId,
            context.signal,
            request.incremental ? request.cursor || request.mirrorCursor : request.mirrorCursor,
            request.incremental,
            request,
          );
    },

    getThreadSyncContent: (request, context) =>
      guard(() => readRangeContent(core[coreState].options.runtime, actorUserId(core, context), request)),

    updateThread: (request) =>
      guard(async () => create(ui.UpdateThreadResponseSchema, { thread: await core.updateThread(request, "owner") })),

    regenerateTitle: (request) =>
      guard(async () => {
        await core.regenerateTitle(request.threadId);

        return create(ui.RegenerateTitleResponseSchema);
      }),

    setGoal: (request) => guard(async () => create(ui.SetGoalResponseSchema, { goal: await core.setGoal(request) })),

    stopBackgroundTask: (request) =>
      guard(() => core.stopBackgroundTask(request).then(() => create(ui.StopBackgroundTaskResponseSchema, {}))),

    cancelWatchdog: (request) =>
      guard(async () =>
        create(ui.CancelWatchdogResponseSchema, {
          watchdog: await core.watchdogs.cancel(request.threadId, request.watchdogId, "cancelled_by_user"),
        }),
      ),

    markThreadSeen: (request) =>
      guard(async () =>
        create(ui.MarkThreadSeenResponseSchema, {
          thread: await core.markThreadSeen(request.threadId, request.upToSeq),
        }),
      ),

    setThreadRead: (request) =>
      guard(async () =>
        create(ui.MarkThreadSeenResponseSchema, { thread: await core.setThreadRead(request.threadId, request.unread) }),
      ),

    setThreadArchived: (request) => threadResponse(() => core.setThreadArchived(request.threadId, request.archived)),

    setThreadSnooze: (request) => threadResponse(() => core.snoozes.set(request)),

    deleteThread: (request) =>
      guard(async () =>
        create(ui.DeleteThreadResponseSchema, { threadIds: await core.deleteThread(request.threadId) }),
      ),

    restoreThread: (request) =>
      guard(async () => create(ui.ListThreadsResponseSchema, { threads: await core.restoreThread(request.threadId) })),
  };
}
