import { MessengerRuntime } from "../messengers/index.ts";
import { textGenerationTarget } from "../memory/reflection-generation.ts";
import { AttachmentStore } from "../store/attachments.ts";
import { AgentEnvironment } from "../agent-environment/service.ts";
import { ConnectorsRuntime, type ConnectorHost } from "../connectors/index.ts";
import { allowFullAccessPermission } from "./live-turn-permissions.ts";
import { create, fromJson } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { toUiSteer, toUiTurn } from "../store/index.ts";
import { AgentBus } from "./agent-bus.ts";
import { Scheduler } from "./scheduler.ts";
import { emptyRepairPlan } from "./thread-repair.ts";
import { threadRepairs } from "./thread-repairs.ts";
import { BackgroundTasks } from "./background-tasks.ts";
import { coreStopTask } from "./core-goals.ts";
import { afterDatabaseCommit } from "../database-runner.ts";
import { confirmScheduleSandboxWorker, eligibleScheduleWorkers } from "./schedule-sandbox.ts";
import { titleContext } from "./thread-titles.ts";
import { BotsRuntime } from "../bots/runtime.ts";
import { botPlatform, describeBotTool, prepareBotTool } from "../bots/platform.ts";
import { replayBotPlatform } from "../bots/platform-replay.ts";
import { GatewayUpdates } from "../updates/runtime.ts";
import { GitHubService, githubReleaseFetch, type GitHubHost } from "../github/index.ts";
import { UpdatePersistence } from "../updates/persistence.ts";
import { coreDeliver } from "./core-commands.ts";
import { coreRedeliver } from "./redeliver.ts";
import { coreState, type GatewayCoreOptions } from "./core-context.ts";
import { coreArchiveThread, coreCheckProvider, coreStartThread } from "./core-threads.ts";
import { coreAnswer, corePublishInteraction } from "./core-interactions.ts";
import { coreQueueSteer, coreSendSteer, coreSteers } from "./core-messages.ts";
import { coreSpawnInstances } from "./core-models.ts";
import { coreAutoTitle, coreGenerateText, coreUiThread } from "./core-titles.ts";
import { coreBackgroundFailure, coreBroadcastThread, coreBroadcastTurn, coreLog, coreRun } from "./core-broadcast.ts";
import { corePublishSchedule } from "./core-schedules.ts";
import type { GatewayCore } from "./core.ts";
import { WorktreeService, type WorktreeHost } from "../worktrees/index.ts";
import { runBotHarness } from "./bot-harness.ts";
import { deliverBotSteer } from "./bot-steer.ts";
import { publishThreadVisual } from "./visual-publication.ts";
import { answerBotThreadApproval } from "./bot-thread-approval.ts";
import { linkedBotThreadApprovals } from "../computers/bot-thread-approvals.ts";
import { publishThreadMedia } from "./image-publication.ts";
import { publishThreadPluginProposal } from "./thread-plugin-proposal.ts";
import { importImageReply } from "./image-markdown.ts";
import { sendThreadMessageToBot } from "./bot-thread-message.ts";
import { releaseFound } from "../updates/found.ts";
import { coreMentionScope, coreWorkerQuery } from "./core-mentions.ts";
import { coreWorkers } from "./core-providers.ts";
import { withGenerationVersion } from "./generation-cancellation.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";
import { requireProjectAgentRoles } from "../project-agent-roles/settings.ts";
import { coreCheckModel } from "./core-models.ts";
import { readTurnPermissions, withTurnPermissionMutation } from "./turn-permission-state.ts";
import { agentThreadCatalog } from "./agent-thread-placement.ts";
import {
  assertProjectAgentToolPolicy,
  cataloguedSubagentRoles,
  resolveSubagentRole,
} from "./thread-project-agent-roles.ts";
import { startAgentThread } from "./agent-thread-start.ts";

export function createCoreMessengers(core: GatewayCore, options: GatewayCoreOptions): MessengerRuntime {
  return new MessengerRuntime({
    userId: options.userId,
    instanceId: options.instanceId,
    runtime: options.runtime,
    transport: options.messengerTransport,
    log: options.log,
    now: () => options.botClock?.() ?? new Date(),
    readAttachment: async (sha256) =>
      (await core[coreState].actions.run(AttachmentStore.use((s) => s.blob(sha256)))).data,
    deliverBotSteer: (input) => deliverBotSteer(core, input),
    wakeBots: () => core.bots.tick(),
    draining: () => core.updates.draining,
    generationTarget: (config) =>
      textGenerationTarget(
        core,
        {
          owner_user_id: options.userId,
          provider: config.provider,
          profile_id: config.providerInstance,
          model: "",
          effort: "",
        },
        { model: config.model, effort: "", ...(config.workerId && { workerId: config.workerId }) },
      ),
    canGenerate: ({ worker, connection }) =>
      !core.updates.draining && connection.isOpen && core.link.connections.get(worker.id) === connection,
  });
}

export function createCoreConnectors(core: GatewayCore, options: GatewayCoreOptions): ConnectorsRuntime {
  return new ConnectorsRuntime(coreConnectorHost(core, options));
}

/** The connectors service's host. Its turn fence is the core's own, keyed by the same runtime (docs/architecture.md). */
export function coreConnectorHost(
  core: GatewayCore,
  options: Pick<GatewayCoreOptions, "runtime" | "userId" | "log" | "messengerTransport">,
): ConnectorHost {
  const { runtime } = options;

  return {
    userId: options.userId,
    runtime,
    github: core.github.accounts,
    messengerTransport: options.messengerTransport,
    log: options.log,
    attachmentLimits: () => core.attachmentLimits,
    interaction: (interaction) =>
      corePublishInteraction(core, interaction).then(() => allowFullAccessPermission(core, interaction)),
    withTurnPermissionMutation: (threadId, perform) => withTurnPermissionMutation(runtime, threadId, perform),
    readTurnPermissions: (threadId, turnId, read) => readTurnPermissions(runtime, threadId, turnId, read),
  };
}

export function createCoreEnvironment(core: GatewayCore, options: GatewayCoreOptions) {
  return new AgentEnvironment({
    github: core.github.accounts,
    ...(options.skillSources && { sources: options.skillSources }),
    runtime: options.runtime,
    userId: options.userId,
    link: core.link,
    changed: () =>
      core.hub.publishOverview(
        create(ui.OverviewUpdateSchema, { change: { case: "agentEnvironmentChanged", value: true } }),
      ),
  });
}

export function createCoreBots(core: GatewayCore, options: GatewayCoreOptions): BotsRuntime {
  return new BotsRuntime({
    runtime: options.runtime,
    userId: options.userId,
    draining: () => options.relocation?.draining || (core.updates?.draining ?? false),
    connectors: core.connectors,
    harness: (input) => runBotHarness(core, input),
    deliverInterrupt: (workerId) => coreRedeliver(core, workerId),
    deliverSteer: (input) => deliverBotSteer(core, input),
    settingsChanged: (settings) =>
      core.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "userSettings", value: settings } })),
    ...(options.botClock && { now: options.botClock }),
    ...(options.botModel && { model: options.botModel }),
    ...(options.log && { log: options.log }),
    platform: (turn, call) => botPlatform(core, options, turn, call),
    replayPlatform: (turn, call) => replayBotPlatform(core, options, turn, call),
    describeTool: (tool, args) => describeBotTool(core, tool, args),
    prepareTool: (turn, call) => prepareBotTool(core, options, turn, call),
    linkedTick: () => core.linkedAgents.tick(),
    answerThreadApproval: (request) => answerBotThreadApproval(core, request),
    linkedThreadApprovals: (botId) => linkedBotThreadApprovals(core.linkedAgents, botId),
  });
}

export function createCoreBus(core: GatewayCore): AgentBus {
  return new AgentBus({
    ownerUserId: core[coreState].options.userId,
    linked: (request, call, caller) => core.linkedAgents.tool(request, call, caller),
    extend: (call, caller, result) => core.linkedAgents.extend(call, caller, result),
    run: (effect) => core[coreState].actions.run(effect),
    permissionMutation: (threadId, perform) =>
      withTurnPermissionMutation(core[coreState].options.runtime, threadId, perform),
    startThread: (row) => coreStartThread(core, row),
    startAgentThread: (source, caller, args, hops, target) =>
      startAgentThread(core, source, caller, args, hops, target),
    agentThreadCatalog: async (caller, args) => {
      const [placement, roles] = await Promise.all([
        caller.memory_audience ? {} : agentThreadCatalog(core, caller, args),
        cataloguedSubagentRoles(core, caller),
      ]);

      return { ...placement, ...roles };
    },
    resolveSubagentRole: (caller, args, base) => resolveSubagentRole(core, caller, args, base),
    prepareWorkspace: async (caller, args) => (await core.worktrees.prepareSpawnWorkspace(caller, args)).request,
    switchWorktree: (source, caller, args, hops) =>
      withTurnPermissionMutation(core[coreState].options.runtime, caller.id, () =>
        core.worktrees.switchAgentWorktree(source, caller, args, hops),
      ),
    nameWorkspace: (thread, prompt) => core.worktrees.nameAutomationBranch(thread, prompt),
    queued: async (threadId, turn) => {
      await coreBroadcastTurn(core, threadId, turn.id); // re-read: the UI gets the turn with its source
      await core.pump(threadId);
    },
    steered: (steerId) => coreSendSteer(core, steerId),
    interaction: (interaction) => corePublishInteraction(core, interaction),
    messageDelegatingBot: async (source, caller, args) => {
      const result = await sendThreadMessageToBot(core, source, caller, args);

      const wake = () => {
        void core.bots.tick().catch(() => coreLog(core, "bots: queue wake failed"));
      };

      if (!core[coreState].actions.defer(wake)) wake();

      return result;
    },
    requestSecret: (source, args, connection) => core.secrets.request(source, args, connection),
    publishMedia: (source, caller, request) => publishThreadMedia(core, source, caller, request),
    proposePlugin: (source, caller, args, connection) =>
      publishThreadPluginProposal(core, source, caller, args, connection),
    importImageReply: (source, caller, itemId) => importImageReply(core, source, caller, itemId),
    renderVisual: (source, caller, args) => publishThreadVisual(core, source, caller, args),
    interrupt: (threadId) => core.interrupt(threadId),
    redeliver: (workerId) => coreRedeliver(core, workerId),
    answer: (by, request) => coreAnswer(core, by, request),
    broadcastThread: (threadId) => coreBroadcastThread(core, threadId),
    inputsChanged: async (threadId) => {
      for (const turn of await coreRun(core, (s) => s.turnsOf(threadId)))
        if (turn.withdrawn === "consumed")
          core.hub.publishThread(
            threadId,
            create(ui.ThreadUpdateSchema, { change: { case: "turn", value: toUiTurn(turn) } }),
          );

      for (const steer of await coreSteers(core, (s) => s.ofThread(threadId)))
        if (steer.status === "failed")
          core.hub.publishThread(
            threadId,
            create(ui.ThreadUpdateSchema, { change: { case: "steer", value: toUiSteer(steer) } }),
          );
    },
    scheduleChanged: (scheduleId) => corePublishSchedule(core, scheduleId),
    spawnInstances: (thread) => coreSpawnInstances(core, thread.worker_id),
    backgroundTask: (call, callerId) => core.backgroundTasks.tool(call, callerId),
    prChecks: (call, source, caller, hops) => core.github.checkWatches.tool(call, source, caller, hops),
    fallbackSteer: async (steerId) => {
      await coreQueueSteer(core, steerId, "the notification could not join its turn");
      await core.pump((await coreSteers(core, (s) => s.steer(steerId))).thread_id);
    },
  });
}

export function createCoreBackgroundTasks(core: GatewayCore, options: GatewayCoreOptions): BackgroundTasks {
  return new BackgroundTasks(
    {
      owner: options.userId,
      run: (effect) => core[coreState].actions.run(effect),
      pump: (threadId) => core.pump(threadId),
      queued: async (threadId, turn) => {
        await coreBroadcastTurn(core, threadId, turn.id); // re-read: the UI gets the turn with its source
        await core.pump(threadId);
      },
      steered: (steerId) => coreSendSteer(core, steerId),
      stop: (threadId, itemId) => coreStopTask(core, threadId, itemId),
      log: (message) => coreLog(core, message),
      afterCommit: (start) => afterDatabaseCommit(options.runtime, start),
    },
    { ...(options.backgroundGraceMs !== undefined && { graceMs: options.backgroundGraceMs }) },
  );
}

export function createCoreGitHub(core: GatewayCore, options: GatewayCoreOptions): GitHubService {
  return new GitHubService(coreGitHubHost(core), options.runtime, options.userId, options.github);
}

export function coreGitHubHost(core: GatewayCore): GitHubHost {
  return {
    publishThreads: (ids) => core.threadsChanged(ids),
    archiveMergedThread: (id) => coreArchiveThread(core, id, true, "merge"),
    reportDetectionFailure: coreBackgroundFailure(core, "GitHub pull request detection failed"),
    scheduleDetectionRepair: (id) => threadRepairs(core).schedule(id, { ...emptyRepairPlan(), detect: true }),
    workerSupports: (workerId, capability) => {
      const connection = core.link.connections.get(workerId);

      return !!connection?.isOpen && connection.hello.capabilities.includes(capability);
    },
    threadCheckout: (threadId) => coreMentionScope(core, create(ui.MentionScopeSchema, { threadId })),
    readGitPrContext: async (workerId, cwd, ancestry) => {
      const result = await coreWorkerQuery(
        core,
        workerId,
        {
          case: "readGitPrContext",
          value: { repoPath: cwd, fresh: true, ...ancestry },
        },
        5_000,
      );

      return result.gitPrContext;
    },
    uploadAttachment: (name, data) => core.uploadAttachment(name, data),
    run: (effect) => core[coreState].actions.run(effect),
    pump: (threadId) => core.pump(threadId),
    queued: async (threadId, turn) => {
      await coreBroadcastTurn(core, threadId, turn.id); // re-read: the UI gets the turn with its source
      await core.pump(threadId);
    },
    steered: (steerId) => coreSendSteer(core, steerId),
    log: (message) => coreLog(core, message),
    changed: (threadId) => coreBroadcastThread(core, threadId),
  };
}

export function createCoreScheduler(core: GatewayCore, options: GatewayCoreOptions): Scheduler {
  return new Scheduler({
    run: (effect) => core[coreState].actions.run(effect),
    queued: async (threadId, turn) => {
      await coreBroadcastTurn(core, threadId, turn.id); // re-read: the UI gets the turn with its source
      await core.pump(threadId);
    },
    owner: options.instanceId,
    userId: options.userId,
    draining: () => options.relocation?.draining ?? false,
    log: (message) => coreLog(core, message),
    changed: (scheduleId) => corePublishSchedule(core, scheduleId),
    prepareWorkspace: (request, userId, sourceId) =>
      core.worktrees.prepareScheduledWorkspace(request, userId, sourceId),
    eligibleWorkers: (schedule) =>
      eligibleScheduleWorkers(core, fromJson(ui.NewThreadScheduleSchema, schedule.new_thread!)),
    confirmSandboxWorker: (workerId, spec) => confirmScheduleSandboxWorker(core, workerId, spec),
    created: async ({ thread, command, newWorktree }, prompt) => {
      core.hub.publishOverview(
        create(ui.OverviewUpdateSchema, { change: { case: "thread", value: coreUiThread(core, thread) } }),
      );
      void coreDeliver(core, thread.worker_id!, command);
      coreAutoTitle(core, thread.id, titleContext({ text: prompt }));

      if (newWorktree) await core.worktrees.nameAutomationBranch(thread, prompt);
    },
  });
}

export function createCoreUpdates(core: GatewayCore, options: GatewayCoreOptions): GatewayUpdates {
  const persistence = new UpdatePersistence(options.runtime, options.userId);

  const releaseFetch = githubReleaseFetch(
    core.github.accounts,
    () => persistence.admin(),
    options.updates?.source?.fetch,
  );

  return new GatewayUpdates({
    ...options.updates,
    source: {
      ...options.updates?.source,
      fetch: releaseFetch,
      cacheScope: releaseFetch.cacheScope,
    },
    departure: (state, target) => core.departures.announce(state, target),
    recovered: (state, reason, target) => core.departures.recover(state, reason, target),
    bundled: core.role === "desktop",
    relocating: () => options.relocation?.draining ?? false,
    idle: async () =>
      core[coreState].pumpAdmissions === 0 && core.bots.idle && ((await options.updates?.idle?.()) ?? true),
    drain: (value) => {
      options.updates?.drain?.(value);

      if (!value) {
        const deferred = [...core[coreState].updateDeferred];
        core[coreState].updateDeferred.clear();

        for (const threadId of deferred)
          void core.pump(threadId).catch(() => coreLog(core, `thread ${threadId}: queue resume failed`));
      }
    },
    persistence,
    changed: () => core.feeds.updatesChanged(),
    found: (release) => releaseFound(core, release),
    authenticate: (credential) => coreRun(core, (s) => s.authenticateWorker(credential)),
  });
}

export function createCoreWorktrees(core: GatewayCore, options: GatewayCoreOptions): WorktreeService {
  return new WorktreeService(coreWorktreeHost(core, options));
}

/** The worktrees service's host: narrow gateway operations, never the core itself (docs/architecture.md). */
export function coreWorktreeHost(core: GatewayCore, options: Pick<GatewayCoreOptions, "userId">): WorktreeHost {
  return {
    userId: options.userId,
    get actions() {
      return core[coreState].actions;
    },
    get github() {
      return core.github.accounts;
    },
    log: (message) => coreLog(core, message),
    connection: (workerId) => core.link.connections.get(workerId),
    workerQuery: (workerId, kind, timeoutMs, query) => coreWorkerQuery(core, workerId, kind, timeoutMs, query),
    workers: () => coreWorkers(core),
    broadcastThread: (threadId) => coreBroadcastThread(core, threadId),
    broadcastTurn: (threadId, turnId) => coreBroadcastTurn(core, threadId, turnId),
    publishThread: (threadId, update) => core.hub.publishThread(threadId, update),
    pump: (threadId) => core.pump(threadId),
    detectGitHub: (threadId) => core.github.detection.request(threadId),
    uiThread: (row) => coreUiThread(core, row),
    generateText: (thread, prompt) => coreGenerateText(core, thread, prompt),
    withGenerationVersion: (version, use) => withGenerationVersion(core, version, use),
    admitCheckoutWrite: (workerId, cwd, work) => core.threadTransfers.writes.admit(workerId, cwd, work),
    connectorMerged: (owner, projectId, workerId, repository, branch, head, signal) =>
      core.connectors.worktreeMerged(owner, projectId, workerId, repository, branch, head, signal),
    requireThreadModule: () => requireThreadModule(core),
    requireProjectAgentRoles: (projectId) => requireProjectAgentRoles(core, projectId),
    checkProvider: (request) => coreCheckProvider(core, request),
    checkModel: (where, model, effort, serviceTier) => coreCheckModel(core, where, model, effort, serviceTier),
    assertAgentToolPolicy: (workerId, provider, policy) =>
      assertProjectAgentToolPolicy(core, workerId, provider, policy),
    startThread: (row) => coreStartThread(core, row),
  };
}
