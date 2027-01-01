import { DEFAULT_PUBLICATION_LIMITS } from "@canopy/domain";
import { createGroupForBot } from "../bot-rooms/bot-management.ts";
import { tickBotRooms } from "../bot-rooms/runtime.ts";
import { FinishChecks } from "../finish-check/runtime.ts";
import { generateFinishCheck } from "./finish-check-generation.ts";
import { completeThreadFinish } from "./finish-thread-step.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  BotsRuntime,
  botPlatform,
  describeBotTool,
  prepareBotTool,
  replayBotPlatform,
  type BotPlatformHost,
} from "../bots/index.ts";
import { linkedBotThreadControls } from "../computers/bot-thread-approvals.ts";
import { runBotHarness, voiceBotWorker } from "./bot-harness.ts";
import { deliverBotSteer } from "./bot-steer.ts";
import { answerBotThreadApproval } from "./bot-thread-approval.ts";
import { publishStoredEvent } from "./core-work-loop.ts";
import { coreRedeliver } from "./redeliver.ts";
import { authorizeBotThreadCall, triggerListableSchedules, triggerThreadReads } from "./bot-thread-audience.ts";
import { authorizeBotProjectCall, currentBotProjectIds } from "./bot-project-access.ts";
import { conversationFiles } from "./bot-files.ts";
import { runBotAutomation } from "./bot-automation-transport.ts";
import { botPoolOrigin } from "../bots/task-pools.ts";
import { coreState, type GatewayCoreOptions } from "./core-context.ts";
import { cancelDelegation } from "./cancel-delegation.ts";
import { coreArchiveThread } from "./core-threads.ts";
import { coreValidateWorkspaceDirectory, planWorkspaceCreation, planWorkspaceUpdate } from "./core-projects.ts";
import type { GatewayCore } from "./core.ts";

export function createCoreBots(core: GatewayCore, options: GatewayCoreOptions): BotsRuntime {
  const host = coreBotPlatformHost(core, options);

  return new BotsRuntime({
    runtime: options.runtime,
    userId: options.userId,
    draining: () => options.relocation?.draining || (core.updates?.draining ?? false),
    connectors: core.connectors,
    harness: (input) => runBotHarness(core, input),
    voiceWorker: (config, discord) => voiceBotWorker(core, config, discord),
    deliverInterrupt: (workerId) => coreRedeliver(core, workerId),
    deliverSteer: (input) => deliverBotSteer(core, input),
    settingsChanged: (settings) =>
      core.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "userSettings", value: settings } })),
    ...(options.botClock && { now: options.botClock }),
    ...(options.botModel && { model: options.botModel }),
    ...(options.log && { log: options.log }),
    platform: (turn, call) => botPlatform(host, turn, call),
    replayPlatform: (turn, call) => replayBotPlatform(host, turn, call),
    runAutomation: (worker, operation, signal, revision) => runBotAutomation(core, worker, operation, signal, revision),
    describeTool: (tool, args) => describeBotTool(host, tool, args),
    prepareTool: (turn, call) => prepareBotTool(host, turn, call),
    roomsTick: () => tickBotRooms(core),
    finishChecks: new FinishChecks({
      owner: options.userId,
      run: (effect) => core[coreState].actions.run(effect),
      generate: (job, source, prompt, admit) =>
        generateFinishCheck(
          core,
          {
            attemptId: job.id,
            workerId: source.workerId,
            provider: source.provider,
            profileId: source.profileId,
            model: source.model,
            prompt,
            deadlineMs: Math.min(job.deadline_ms, source.deadlineMs ?? Infinity),
          },
          admit,
        ),
      complete: (job, id, admit) => completeThreadFinish(core, job.owner_user_id, job.source_id, id, admit),
      publish: (notice) => publishStoredEvent(core, notice.threadId, notice),
      log: () => options.log?.("Finish check queue tick failed"),
    }),
    linkedTick: () => core.linkedAgents.tick(),
    answerThreadApproval: (request, owner) => answerBotThreadApproval(core, request, owner),
    linkedThreadControls: (botId) => linkedBotThreadControls(core.linkedAgents, botId),
  });
}

/** The bots service's platform host: narrow gateway operations, never the core itself (docs/architecture.md). */
export function coreBotPlatformHost(
  core: GatewayCore,
  options: Pick<GatewayCoreOptions, "userId" | "runtime" | "messengerTransport" | "attachmentLimits">,
): BotPlatformHost {
  return {
    userId: options.userId,
    runtime: options.runtime,
    messengerTransport: options.messengerTransport,
    defaultAttachmentLimits: options.attachmentLimits ?? DEFAULT_PUBLICATION_LIMITS,
    get actions() {
      return core[coreState].actions;
    },
    get bots() {
      return core.bots;
    },
    get messengers() {
      return core.messengers;
    },
    get linkedAgents() {
      return core.linkedAgents;
    },
    attachmentLimits: () => core.publicationLimits,
    connection: (workerId) => core.link.connections.get(workerId),
    draining: () => core.updates.draining,
    localNodeId: () => core.computers?.hello().nodeId,
    redirect: (kind, id) => core.computers?.redirects.map(kind, id) ?? id,
    batchCall: (request) => core.connectors.batchCall(request),
    botAction: (turn, call, perform) => core.botAction(turn, call, perform),
    authorizeThreadCall: (turn, call, mode) => authorizeBotThreadCall(core, turn, call, mode),
    triggerThreadReads: (turn) => triggerThreadReads(core, turn),
    triggerListableSchedules: (ids) => triggerListableSchedules(core, ids),
    currentProjectIds: (turn) => currentBotProjectIds(core, turn),
    authorizeProjectCall: (turn, call, scope) => authorizeBotProjectCall(core, turn, call, scope),
    conversationFiles: (turn, ids) => conversationFiles(core, turn, ids),
    startBotThread: (turn, call, request) => core.startBotThread(turn, call, request),
    sendBotThreadMessage: (turn, call, threadId, text, delivery) =>
      core.sendBotThreadMessage(turn, call, threadId, text, delivery),
    updateBotThread: (turn, call, request) => core.updateBotThread(turn, call, request),
    archiveThread: (threadId, archived, reason, authorize) =>
      coreArchiveThread(core, threadId, archived, reason, "tree", authorize),
    inheritedWorkspace: (request, userId, sourceId) => core.worktrees.inheritedWorkspace(request, userId, sourceId),
    overview: () => core.overview(),
    automationPools: async (turn) => {
      if (turn.conversation_id || turn.handoff_configuration || turn.exchange_id) return [];
      const pools = await core.workerPools.automationPools({ kind: "bot", id: turn.bot_id });

      return pools.length && (await core[coreState].actions.run(botPoolOrigin(options.userId, turn))) ? pools : [];
    },
    listProviderInstances: () => core.listProviderInstances(),
    setInstanceWorker: (request) => core.setInstanceWorker(request),
    setInstanceModels: (request) => core.setInstanceModels(request),
    listModels: (request) => core.listModels(request),
    listDirectory: (workerId, path) => core.listDirectory(workerId, path),
    listThreads: (projectId, includeArchived) => core.listThreads(projectId, includeArchived),
    getThread: (threadId) => core.getThread(threadId),
    updateThread: (request, source) => core.updateThread(request, source),
    deleteThread: (threadId) => core.deleteThread(threadId),
    interrupt: (threadId) => core.interrupt(threadId),
    cancelDelegation: (turn, call) => cancelDelegation(core, turn, call),
    regenerateTitle: (threadId) => core.regenerateTitle(threadId),
    setGoal: (request) => core.setGoal(request),
    stopBackgroundTask: (request) => core.stopBackgroundTask(request),
    answerInteraction: (request, bot) => core.answerInteraction(request, bot),
    settings: () => core.settings(),
    updateUserSettings: (request, settings) => core.updateUserSettings(request, settings),
    updateProjectSettings: (request, signal) => core.updateProjectSettings(request, signal),
    listSchedules: (request) => core.listSchedules(request),
    createSchedule: (request, author) => core.createSchedule(request, author),
    updateSchedule: (request, author) => core.updateSchedule(request, author),
    setScheduleStatus: (request) => core.setScheduleStatus(request),
    createBotGroup: (input) => core[coreState].actions.run(createGroupForBot(options.userId, input)),
    createProject: (name) => core.createProject(name),
    renameProject: (projectId, name) => core.renameProject(projectId, name),
    archiveProject: (projectId) => core.archiveProject(projectId),
    updateWorkspace: (request) => core.updateWorkspace(request),
    removeWorkspace: (workspaceId) => core.removeWorkspace(workspaceId),
    planWorkspaceCreation: (request) => planWorkspaceCreation(core, request),
    planWorkspaceUpdate: (request, path) => planWorkspaceUpdate(core, request, path),
    validateWorkspaceDirectory: (workerId, path) => coreValidateWorkspaceDirectory(core, workerId, path),
    uploadAttachment: (name, data) => core.uploadAttachment(name, data),
  };
}
