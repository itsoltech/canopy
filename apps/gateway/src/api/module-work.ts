import { isMessage, type Message } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import type { ModuleId } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { coreState } from "../core/core-context.ts";
import { actorUserId } from "./actor.ts";
import type { GatewayCore } from "../core/core.ts";
import {
  BOT_THREADS_DISCONNECTED,
  botThreadConnectionEnabled,
  moduleDisabledMessage,
  ownerModuleEnabled,
} from "../store/module-access.ts";
import { PLAIN, stream, unary, type Handler } from "./routed-context.ts";
import type { UiHandlers } from "./ui-service.ts";

/** RPCs that start work, including operations exposed by stale clients. Settings,
 * history, cancellation, cleanup, and worker administration remain reachable.
 * ListIssues is an independent owner read. */
const threadWork = new Set<string>([
  "createThread",
  "createThreadWithProgress",
  "continueThreadInWorktree",
  "previewThreadTransfer",
  "startThreadTransfer",
  "sendMessage",
  "switchThreadProvider",
  "regenerateTitle",
  "rewindThread",
  "restoreThreadRewind",
  "prepareThreadRewind",
  "restoreQueuedTurn",
  "steerQueuedTurn",
  "answerInteraction",
  "answerThreadSecret",
  "updateTurnPermissions",
  "createSchedule",
  "updateSchedule",
  "setScheduleStatus",
  "setGoal",
  "investigateDiagnostics",
  "continueImportedThread",
  "startImport",
  "scanImport",
  "resumeImportRun",
  "addProject",
  "cloneProject",
  "copyWorkspace",
  "getWorkspaceCopyManifest",
  "workspaceCopySource",
  "workspaceCopyTarget",
  "startWorkspaceCopy",
  "retryWorkspaceCopyJob",
  "switchWorkspaceBranch",
  "cleanUpFailedWorktree",
  "sendAgentPreviewInput",
  "resetThreadBrowser",
  "runAgentTool",
  "pullThreadOrigin",
  "switchThreadBranch",
  "listThreadBranches",
  "getThreadGitStatus",
  "revealThreadDirectory",
  "readThreadFile",
  "listThreadDirectory",
  "listThreadDiff",
  "readThreadDiff",
  "getThreadFileHighlight",
  "watchThreadFiles",
  "revealThreadFile",
  "revealDesktopThreadFile",
  "searchFiles",
  "searchIssues",
  "getNewThreadSuggestion",
  "listMentionCatalog",
  "writeThreadFile",
  "creativeEdit",
  "deleteThreadFile",
  "openThreadFile",
  "watchPullRequest",
  // Project PR listing and resolution stay available when this module is suspended.
  "linkThreadPullRequest",
  "preparePullRequestContext",
  "preparePullRequestMutation",
  "createPullRequestComment",
  "replyPullRequestReviewThread",
  "updatePullRequestComment",
  "deletePullRequestComment",
  "setPullRequestFileViewed",
  "addPullRequestReviewComment",
  "submitPullRequestReview",
  "setPullRequestReviewThreadResolved",
  "preparePullRequestDraftContext",
  "createPullRequest",
  "setPullRequestDraft",
  "mergePullRequest",
  "setPullRequestQueue",
  "setPullRequestAutoMerge",
  "updatePullRequestBranch",
  "setPullRequestOpen",
  "updatePullRequestDetails",
  "requestPullRequestReviewers",
  "setPullRequestAssignees",
  "setPullRequestLabels",
  "rerunPullRequestChecks",
] satisfies (keyof UiHandlers)[]);

const botWork = new Set<string>([
  "createBot",
  "manageDiscordAccess",
  "getBot",
  "listBotDelegatedThreads",
  "generateBotMascot",
  "createBotRoom",
  "postBotRoomMessage",
  "controlBotRoom",
  "sendBotMessage",
  "summarizeBotConversation",
  "setBotMessageReaction",
  "retryBot",
  "answerBotApproval",
  "setBotRoutineEnabled",
  "setBotTriggerEnabled",
] satisfies (keyof UiHandlers)[]);

function workModule(method: string, request?: Message): ModuleId | undefined {
  if (method === "watchAgentPreview")
    return isMessage(request, ui.WatchAgentPreviewRequestSchema) && request.botId ? "bots" : "threads";

  if (method === "watchCodexVoice")
    return isMessage(request, ui.WatchCodexVoiceRequestSchema) && request.botId ? "bots" : "threads";

  if (threadWork.has(method)) return "threads";

  return botWork.has(method) ? "bots" : undefined;
}

export function moduleStreamSignal(core: GatewayCore, method: string, signal: AbortSignal, request?: Message) {
  const module = workModule(method, request);

  return module ? AbortSignal.any([signal, core[coreState].moduleStreams[module].signal]) : signal;
}

/** `userId` is the user whose module settings apply: the caller, or the owner for a linked computer. */
export async function requireModuleWork(core: GatewayCore, userId: string, method: string, request: Message) {
  const module = workModule(method, request);

  if (!module) return;

  if (isMessage(request, bots.ListBotDelegatedThreadsRequestSchema)) {
    if (!(await core[coreState].actions.run(botThreadConnectionEnabled(userId))))
      throw new ConnectError(BOT_THREADS_DISCONNECTED, Code.FailedPrecondition);

    return;
  }

  // Ordinary bot metadata remains available in settings while Bots is off.
  if (isMessage(request, bots.GetBotRequestSchema) && !request.includePendingApprovals) return;

  // Attaching an existing directory to a project is available through Settings.
  if (method === "addProject" && isMessage(request, ui.AddProjectRequestSchema) && request.source.case !== "clone")
    return;

  if (isMessage(request, ui.SetScheduleStatusRequestSchema) && request.status !== "active") return;

  if (isMessage(request, ui.SetGoalRequestSchema) && ["clear", "pause"].includes(request.action)) return;

  if (
    isMessage(request, ui.ControlBotRoomRequestSchema) &&
    !["refresh_synthesis", "retry_synthesis", "close_collection"].includes(request.action)
  )
    return;

  if (isMessage(request, bots.SetBotRoutineEnabledRequestSchema) && !request.enabled) return;

  if (isMessage(request, bots.SetBotTriggerEnabledRequestSchema) && !request.enabled) return;

  if (isMessage(request, ui.WorkspaceCopySourceRequestSchema) && request.release) return;

  if (isMessage(request, ui.WorkspaceCopyTargetRequestSchema) && request.operation?.action.case === "cancel") return;

  // Settings → Agent tools operates on a separate worker session.
  if (isMessage(request, ui.RunAgentToolRequestSchema) && !PLAIN.test(request.operation?.session ?? "")) return;

  if (!(await core[coreState].actions.run(ownerModuleEnabled(userId, module))))
    throw new ConnectError(moduleDisabledMessage(module), Code.FailedPrecondition);
}

/** Guard at the originating gateway before draft receipts or routing to a peer.
 * remoteServe repeats the check at the destination using its current settings. */
export function guardModuleWork(core: GatewayCore, handlers: UiHandlers): UiHandlers {
  // SAFETY: The wrapper calls the same handler with the message decoded for that method.
  const own = handlers as Record<string, Handler>;

  for (const method of ui.GatewayService.methods) {
    const module = workModule(method.localName);

    if (!module) continue;
    const handle = own[method.localName]!;

    own[method.localName] =
      method.methodKind === "unary"
        ? async (request, context) => {
            await requireModuleWork(core, actorUserId(core, context), method.localName, request);

            return unary(handle, request, context);
          }
        : async function* (request, context) {
            const signal = moduleStreamSignal(core, method.localName, context.signal, request);
            await requireModuleWork(core, actorUserId(core, context), method.localName, request);
            signal.throwIfAborted();
            yield* stream(handle, request, { ...context, signal });
          };
  }

  return handlers;
}
