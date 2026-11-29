import { loginAuthorized } from "./automation-permissions.ts";
import { createCoreGitHub } from "./core-github.ts";
import { CliImports } from "../imports/index.ts";
import { WorkspaceCopyJobs } from "../workspace-copy/jobs.ts";
import { ThreadTransfers } from "../thread-transfers/index.ts";
import type { GitHubAccounts } from "../github/service.ts";
import { GitHubDetection } from "../github/detection.ts";
import { Diagnostics } from "../diagnostics/service.ts";
import { create } from "@bufbuild/protobuf";
import {
  createCoreBots,
  createCoreBus,
  createCoreCheckWatches,
  createCoreConnectors,
  createCoreEnvironment,
  createCoreScheduler,
  createCoreUpdates,
} from "./core-composition.ts";
import { ui } from "@canopy/contracts";

import { SettingsStore } from "../store/index.ts";
import type { WorkerLink } from "../worker-link/index.ts";
import { DEFAULT_ATTACHMENT_LIMITS, type AttachmentLimits } from "@canopy/domain";
import { AgentBus } from "./agent-bus.ts";
import { BackgroundTasks } from "./background-tasks.ts";
import type { PrCheckWatches } from "./pr-check-watches.ts";
import { Hub } from "./hub.ts";
import { OwnerFeeds } from "./owner-feeds.ts";
import { Scheduler } from "./scheduler.ts";
import { BotsRuntime } from "../bots/runtime.ts";
import { ThreadSecrets } from "./thread-secrets.ts";
import { ActionContext } from "./action-context.ts";
import type { ConnectorsRuntime } from "../connectors/runtime.ts";
import { MessengerRuntime } from "../messengers/runtime.ts";
import { WorkerAdministration } from "./worker-administration.ts";
import { MobileDevices } from "./mobile-devices.ts";
import { MobilePush } from "../push/mobile-push.ts";
import { DesktopControl } from "../desktop-updates/control.ts";
import { LocalAppControl } from "../desktop-updates/local.ts";
import { DesktopUpdateStore } from "../desktop-updates/store.ts";
import { GatewayUpdates } from "../updates/runtime.ts";
import { createGatewayDepartures, type GatewayDepartures } from "../updates/departures.ts";
import { UpdateCenter } from "../updates/center.ts";
import { createUpdateCenter } from "../updates/center-composition.ts";
import { releaseFound } from "../updates/found.ts";
import { WorkerSsh } from "./worker-ssh.ts";
import { CliTools } from "./cli-tools.ts";
import { type AgentTools, coreAgentToolsMethods, type CoreAgentToolsMethods } from "./agent-tools.ts";
import { createCoreAgentTools } from "./automation-composition.ts";
import { AgentPreviews } from "./agent-previews.ts";
import { ProviderAccounts } from "./provider-accounts.ts";
import { ProviderUsage } from "./provider-usage.ts";
import { ProxyAccountsMonitor } from "./proxy-accounts.ts";
import type { AgentEnvironment } from "../agent-environment/service.ts";
import type { LinkedComputers } from "../computers/runtime.ts";
import type { NetworkAccess } from "../network/network.ts";
import { LinkedAgents } from "../computers/agents.ts";
import type { GatewayRole } from "../role.ts";
import { coreState, GatewayCoreState, type GatewayCoreOptions } from "./core-context.ts";
import { createCoreWorkerLink } from "./core-workers.ts";
import { coreAttachmentsMethods, type CoreAttachmentsMethods } from "./core-attachments.ts";
import { coreBotThreadsMethods, type CoreBotThreadsMethods } from "./core-bot-threads.ts";
import {
  coreBroadcastMethods,
  coreBroadcastTurn,
  coreBroadcastWorkers,
  coreLog,
  coreRun,
  type CoreBroadcastMethods,
} from "./core-broadcast.ts";
import { coreGoalsMethods, coreStopTask, type CoreGoalsMethods } from "./core-goals.ts";
import { coreInteractionsMethods, type CoreInteractionsMethods } from "./core-interactions.ts";
import { coreMentionsMethods, type CoreMentionsMethods } from "./core-mentions.ts";
import { coreMessagesMethods, coreSendSteer, type CoreMessagesMethods } from "./core-messages.ts";
import { coreModelsMethods, type CoreModelsMethods } from "./core-models.ts";
import { coreProjectsMethods, type CoreProjectsMethods } from "./core-projects.ts";
import { coreProvidersMethods, type CoreProvidersMethods } from "./core-providers.ts";
import { coreQueueMethods, type CoreQueueMethods } from "./core-queue.ts";
import { coreSchedulesMethods, type CoreSchedulesMethods } from "./core-schedules.ts";
import { coreSettingsMethods, type CoreSettingsMethods } from "./core-settings.ts";
import { coreThreadsMethods, type CoreThreadsMethods } from "./core-threads.ts";
import { coreRewindMethods, type CoreRewindMethods } from "./core-rewind.ts";
import { coreTitlesMethods, type CoreTitlesMethods } from "./core-titles.ts";
import { coreWatchMethods, type CoreWatchMethods } from "./core-watch.ts";
import { coreWorkLoopMethods, type CoreWorkLoopMethods } from "./core-work-loop.ts";
import { coreWorktreesMethods, type CoreWorktreesMethods } from "../worktrees/core-worktrees.ts";
import { coreWorktreeLifecycleMethods, type CoreWorktreeLifecycleMethods } from "../worktrees/core-lifecycle.ts";
import { WorktreeCleanupSchedule } from "../worktrees/cleanup-schedule.ts";
import { updateTurnPermissions } from "./live-turn-permissions.ts";
import { ThreadSnoozes } from "./thread-snoozes.ts";
import { ThreadInactivityArchive } from "./thread-inactivity-archive.ts";
import {
  getProjectAgentRoles,
  type ProjectRoleQueryOptions,
  type ProjectRoleScope,
} from "../project-agent-roles/catalog.ts";

export { describeError, InvalidError, UnavailableError } from "./core-context.ts";

export type { CoreRuntime, CoreServices, GatewayCoreOptions } from "./core-context.ts";

export class GatewayCore {
  readonly diagnostics: Diagnostics;
  readonly accounts = new ProviderAccounts(this);
  readonly usage = new ProviderUsage(this);
  readonly proxyAccounts = new ProxyAccountsMonitor(this);
  readonly snoozes = new ThreadSnoozes(this);
  readonly inactivityArchive = new ThreadInactivityArchive(this);
  readonly role: GatewayRole;
  readonly offerOnboarding: boolean;
  readonly [coreState] = new GatewayCoreState();
  declare sweep: CoreWorkLoopMethods["sweep"];
  declare startSweep: CoreWorkLoopMethods["startSweep"];
  declare stopSweep: CoreWorkLoopMethods["stopSweep"];
  declare pump: CoreWorkLoopMethods["pump"];
  declare reorderQueuedTurns: CoreQueueMethods["reorderQueuedTurns"];
  declare editQueuedTurn: CoreQueueMethods["editQueuedTurn"];
  declare deleteQueuedTurn: CoreQueueMethods["deleteQueuedTurn"];
  declare restoreQueuedTurn: CoreQueueMethods["restoreQueuedTurn"];
  declare steerQueuedTurn: CoreQueueMethods["steerQueuedTurn"];
  declare overview: CoreProjectsMethods["overview"];
  declare listDirectory: CoreProjectsMethods["listDirectory"];
  declare createProject: CoreProjectsMethods["createProject"];
  declare renameProject: CoreProjectsMethods["renameProject"];
  declare setProjectColor: CoreProjectsMethods["setProjectColor"];
  declare setProjectImage: CoreProjectsMethods["setProjectImage"];
  declare archiveProject: CoreProjectsMethods["archiveProject"];
  declare createWorkspace: CoreProjectsMethods["createWorkspace"];
  declare updateWorkspace: CoreProjectsMethods["updateWorkspace"];
  declare removeWorkspace: CoreProjectsMethods["removeWorkspace"];
  declare listThreads: CoreThreadsMethods["listThreads"];
  declare listArchivedThreads: CoreThreadsMethods["listArchivedThreads"];
  declare getThread: CoreThreadsMethods["getThread"];
  declare reorderThread: CoreThreadsMethods["reorderThread"];
  declare setThreadRead: CoreThreadsMethods["setThreadRead"];
  declare setThreadArchived: CoreThreadsMethods["setThreadArchived"];
  declare deleteThread: CoreThreadsMethods["deleteThread"];
  declare restoreThread: CoreThreadsMethods["restoreThread"];
  declare markThreadSeen: CoreThreadsMethods["markThreadSeen"];
  declare createThread: CoreThreadsMethods["createThread"];
  declare prepareThreadRewind: CoreRewindMethods["prepareThreadRewind"];
  declare rewindThread: CoreRewindMethods["rewindThread"];
  declare restoreThreadRewind: CoreRewindMethods["restoreThreadRewind"];
  declare getThreadRewind: CoreRewindMethods["getThreadRewind"];
  declare startBotThread: CoreBotThreadsMethods["startBotThread"];
  declare watchBotThread: CoreBotThreadsMethods["watchBotThread"];
  declare botThreadQueued: CoreBotThreadsMethods["botThreadQueued"];
  declare sendBotThreadMessage: CoreBotThreadsMethods["sendBotThreadMessage"];
  declare updateBotThread: CoreBotThreadsMethods["updateBotThread"];
  declare archiveBotThread: CoreBotThreadsMethods["archiveBotThread"];
  declare uploadAttachment: CoreAttachmentsMethods["uploadAttachment"];
  declare getAttachment: CoreAttachmentsMethods["getAttachment"];
  declare getThreadBlob: CoreAttachmentsMethods["getThreadBlob"];
  declare listMentionCatalog: CoreMentionsMethods["listMentionCatalog"];
  getProjectAgentRoles(scope: ProjectRoleScope, options?: ProjectRoleQueryOptions) {
    return getProjectAgentRoles(this, scope, options);
  }

  declare searchFiles: CoreMentionsMethods["searchFiles"];
  declare searchThreads: CoreMentionsMethods["searchThreads"];
  declare sendMessage: CoreMessagesMethods["sendMessage"];
  declare updateThread: CoreMessagesMethods["updateThread"];
  updateTurnPermissions(request: ui.UpdateTurnPermissionsRequest): Promise<ui.Turn> {
    return updateTurnPermissions(this, request);
  }

  declare interrupt: CoreMessagesMethods["interrupt"];
  declare regenerateTitle: CoreTitlesMethods["regenerateTitle"];
  declare listModels: CoreModelsMethods["listModels"];
  declare listProviderInstances: CoreProvidersMethods["listProviderInstances"];
  declare listProxies: CoreProvidersMethods["listProxies"];
  declare saveProxy: CoreProvidersMethods["saveProxy"];
  declare deleteProxy: CoreProvidersMethods["deleteProxy"];
  declare testProxy: CoreProvidersMethods["testProxy"];
  declare refreshProxyAccounts: CoreProvidersMethods["refreshProxyAccounts"];
  declare setProxyAccountPlan: CoreProvidersMethods["setProxyAccountPlan"];
  declare moveInstanceToProxy: CoreProvidersMethods["moveInstanceToProxy"];
  declare saveProviderInstance: CoreProvidersMethods["saveProviderInstance"];
  declare deleteProviderInstance: CoreProvidersMethods["deleteProviderInstance"];
  declare setInstanceWorkers: CoreProvidersMethods["setInstanceWorkers"];
  declare setInstanceWorker: CoreProvidersMethods["setInstanceWorker"];
  declare setInstanceModels: CoreProvidersMethods["setInstanceModels"];
  declare refreshProviders: CoreProvidersMethods["refreshProviders"];
  declare installCli: CoreProvidersMethods["installCli"];
  declare checkCliUpdates: CoreProvidersMethods["checkCliUpdates"];
  declare setWorkerCliUpdateSettings: CoreProvidersMethods["setWorkerCliUpdateSettings"];
  declare installAgentTool: CoreAgentToolsMethods["installAgentTool"];
  declare refreshAgentTools: CoreAgentToolsMethods["refreshAgentTools"];
  declare runAgentTool: CoreAgentToolsMethods["runAgentTool"];
  declare setAgentToolEnabled: CoreAgentToolsMethods["setAgentToolEnabled"];
  declare startProviderLogin: CoreProvidersMethods["startProviderLogin"];
  declare completeProviderLogin: CoreProvidersMethods["completeProviderLogin"];
  declare logoutProvider: CoreProvidersMethods["logoutProvider"];
  declare syncProviderInstances: CoreProvidersMethods["syncProviderInstances"];
  declare answerInteraction: CoreInteractionsMethods["answerInteraction"];
  declare movedHistory: CoreWatchMethods["movedHistory"];
  declare createMovedThread: CoreWatchMethods["createMovedThread"];
  declare watchThread: CoreWatchMethods["watchThread"];
  declare watchOverview: CoreWatchMethods["watchOverview"];
  declare settings: CoreSettingsMethods["settings"];
  declare updateUserSettings: CoreSettingsMethods["updateUserSettings"];
  declare updateProjectSettings: CoreSettingsMethods["updateProjectSettings"];
  declare listSchedules: CoreSchedulesMethods["listSchedules"];
  declare createSchedule: CoreSchedulesMethods["createSchedule"];
  declare updateSchedule: CoreSchedulesMethods["updateSchedule"];
  declare previewSchedule: CoreSchedulesMethods["previewSchedule"];
  declare setScheduleStatus: CoreSchedulesMethods["setScheduleStatus"];
  declare setGoal: CoreGoalsMethods["setGoal"];
  declare stopBackgroundTask: CoreGoalsMethods["stopBackgroundTask"];
  declare getWorktreeSettings: CoreWorktreesMethods["getWorktreeSettings"];
  declare updateWorktreeSettings: CoreWorktreesMethods["updateWorktreeSettings"];
  declare listGitRefs: CoreWorktreesMethods["listGitRefs"];
  declare listWorktrees: CoreWorktreeLifecycleMethods["listWorktrees"];
  declare cleanupWorktrees: CoreWorktreeLifecycleMethods["cleanupWorktrees"];
  declare removeWorktree: CoreWorktreeLifecycleMethods["removeWorktree"];
  declare revealWorktree: CoreWorktreeLifecycleMethods["revealWorktree"];
  declare threadsChanged: CoreBroadcastMethods["threadsChanged"];
  declare botAction: CoreBroadcastMethods["botAction"];

  computers?: LinkedComputers;

  network?: NetworkAccess;

  readonly updates: GatewayUpdates;
  readonly departures: GatewayDepartures;
  readonly updateCenter: UpdateCenter;

  readonly mobile: MobileDevices;
  readonly mobilePush: MobilePush;
  readonly desktopControl: DesktopControl;
  /** Local mode: this desktop app's own control channel (remote app updates from linked computers). */
  readonly appControl: LocalAppControl;

  readonly workers: WorkerAdministration;

  readonly workerSsh: WorkerSsh;

  /** Provider CLIs on the owner's workers: reports, latest versions, installs (docs/provider-cli.md). */
  readonly cli: CliTools;
  readonly agentTools: AgentTools;
  readonly agentPreviews: AgentPreviews;
  readonly environment: AgentEnvironment;

  readonly connectors: ConnectorsRuntime;
  readonly messengers: MessengerRuntime;
  readonly github: GitHubAccounts;
  #githubDetection: GitHubDetection | undefined;
  get githubDetection() {
    return (this.#githubDetection ??= new GitHubDetection(this));
  }

  readonly secrets: ThreadSecrets;

  readonly bots: BotsRuntime;

  readonly link: WorkerLink;

  readonly hub: Hub;
  /** Bot summaries and connector/proxy changes pushed to overview subscribers. */
  readonly feeds: OwnerFeeds;

  readonly bus: AgentBus;

  readonly linkedAgents: LinkedAgents;

  readonly scheduler: Scheduler;
  readonly worktreeCleanup: WorktreeCleanupSchedule;

  /** Background tasks for their agents: the tools, and the notes about every end (docs/execution.md, "Pobudka"). */
  readonly backgroundTasks: BackgroundTasks;

  /** CI check watches of linked pull requests for their agents (docs/agent-bus.md, "Checki CI"). */
  readonly checkWatches: PrCheckWatches;

  /** Settings → Import: threads of the agent CLIs on the owner's workers (docs/import.md). */
  readonly imports: CliImports;

  /** Background workspace copies (docs/workspace-copy.md). */
  readonly copyJobs: WorkspaceCopyJobs;

  /** Moving threads with their sessions and files between workers (docs/thread-transfers.md). */
  readonly threadTransfers = new ThreadTransfers(this);

  constructor(options: GatewayCoreOptions) {
    this.role = options.role ?? "server";
    this.offerOnboarding = options.offerOnboarding ?? false;
    this.imports = new CliImports(this);
    this.copyJobs = new WorkspaceCopyJobs(this);
    this[coreState].options = options;
    this.diagnostics = new Diagnostics(this, options);
    this[coreState].actions = new ActionContext(options.runtime);
    this.hub = new Hub(
      (action) => this[coreState].actions.defer(action),
      (metric, value) => this.diagnostics.collector.measure(metric, value),
    );
    this.feeds = new OwnerFeeds(this);
    this.departures = createGatewayDepartures(this, options);
    this.linkedAgents = new LinkedAgents(this, options, {
      run: (effect) => this[coreState].actions.run(effect),
      transaction: (perform) => this[coreState].actions.transaction(perform),
    });
    this.mobile = new MobileDevices({
      runtime: options.runtime,
      userId: options.userId,
      network: () => this.network,
      publish: (update) => this.hub.publishOverview(update),
    });
    this.mobilePush = MobilePush.forGateway(options);
    this.desktopControl = new DesktopControl(
      new DesktopUpdateStore(options.runtime, options.userId),
      this.mobile,
      (value) =>
        this.hub.publishOverview(
          create(ui.OverviewUpdateSchema, {
            change: { case: "desktopUpdate", value },
          }),
        ),
      (credential) => coreRun(this, (s) => s.authenticateWorker(credential)),
      (release) => releaseFound(this, release),
    );
    this.appControl = new LocalAppControl(options.runtime, options.userId, () => this.feeds.updatesChanged());
    this.github = createCoreGitHub(this, options);
    this.connectors = createCoreConnectors(this, options);
    this.bots = createCoreBots(this, options);
    this.link = createCoreWorkerLink(this);
    this.messengers = new MessengerRuntime(this, options);
    this.updates = createCoreUpdates(this, options);
    this.workers = new WorkerAdministration({
      runtime: options.runtime,
      userId: options.userId,
      link: this.link,
      disconnectUpdates: (workerId) => this.updates.service.disconnect(workerId),
      network: () => this.network,
      publish: (value) =>
        this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "enrollment", value } })),
      removed: async (value) => {
        this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "workerRemoved", value } }));

        for (const project of await coreRun(this, (s) => s.listProjects(options.userId))) {
          this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "project", value: project } }));
        }
      },
      changed: () => coreBroadcastWorkers(this),
    });
    this.cli = new CliTools({
      runtime: options.runtime,
      userId: options.userId,
      link: this.link,
      ...(options.cliLatest && { latest: options.cliLatest }),
      changed: (workerId) => coreBroadcastWorkers(this, "status", workerId),
      log: (message) => coreLog(this, message),
    });
    this.agentTools = createCoreAgentTools(this, options);
    this.agentPreviews = new AgentPreviews(this);
    this.environment = createCoreEnvironment(this, options);
    this.workerSsh = new WorkerSsh({
      runtime: options.runtime,
      userId: options.userId,
      workers: this.workers,
      updates: this.updates,
      ...(options.sshSecretsKey && { secretsKey: options.sshSecretsKey }),
    });
    this.secrets = new ThreadSecrets({
      runtime: options.runtime,
      link: this.link,
      hub: this.hub,
      userId: options.userId,
      ...(options.secretTtlMs !== undefined && { ttlMs: options.secretTtlMs }),
      loginAdmitted: (connection, scope, authorization, name) =>
        loginAuthorized(this, connection, scope, authorization, name),
    });
    this.secrets.start();
    this.bus = createCoreBus(this);
    this.backgroundTasks = new BackgroundTasks(
      {
        owner: options.userId,
        run: (effect) => this[coreState].options.runtime.runPromise(effect),
        pump: (threadId) => this.pump(threadId),
        queued: async (threadId, turn) => {
          await coreBroadcastTurn(this, threadId, turn.id); // re-read: the UI gets the turn with its source
          await this.pump(threadId);
        },
        steered: (steerId) => coreSendSteer(this, steerId),
        stop: (threadId, itemId) => coreStopTask(this, threadId, itemId),
        log: (message) => coreLog(this, message),
      },
      { ...(options.backgroundGraceMs !== undefined && { graceMs: options.backgroundGraceMs }) },
    );
    this.checkWatches = createCoreCheckWatches(this);
    // Ticks only after start() (main.ts); tests drive tick() directly.
    this.scheduler = createCoreScheduler(this, options);
    this.worktreeCleanup = new WorktreeCleanupSchedule(this);
    this.updateCenter = createUpdateCenter(this);
  }

  get online(): ReadonlySet<string> {
    return new Set([...this.link.connections.values()].flatMap((c) => (c.isOpen ? [c.workerId] : [])));
  }

  // ------------------------------------------------------------------ attachments

  get attachmentLimits(): Promise<AttachmentLimits> {
    const { actions, options } = this[coreState];

    return actions.run(SettingsStore.use((s) => s.user(options.userId))).then((user) =>
      user.attachmentLimits
        ? {
            maxFileBytes: Number(user.attachmentLimits.maxFileBytes),
            maxMessageBytes: Number(user.attachmentLimits.maxMessageBytes),
            maxFiles: user.attachmentLimits.maxFiles,
          }
        : (options.attachmentLimits ?? DEFAULT_ATTACHMENT_LIMITS),
    );
  }
}

// Keep class method descriptors and the original receiver while composing the domain operations.
for (const methods of [
  coreWorkLoopMethods,
  coreQueueMethods,
  coreProjectsMethods,
  coreThreadsMethods,
  coreRewindMethods,
  coreBotThreadsMethods,
  coreAttachmentsMethods,
  coreMentionsMethods,
  coreMessagesMethods,
  coreTitlesMethods,
  coreModelsMethods,
  coreProvidersMethods,
  coreAgentToolsMethods,
  coreInteractionsMethods,
  coreWatchMethods,
  coreSettingsMethods,
  coreSchedulesMethods,
  coreGoalsMethods,
  coreBroadcastMethods,
  coreWorktreesMethods,
  coreWorktreeLifecycleMethods,
]) {
  const descriptors = Object.getOwnPropertyDescriptors(methods);

  for (const descriptor of Object.values(descriptors)) descriptor.enumerable = false;
  Object.defineProperties(GatewayCore.prototype, descriptors);
}
