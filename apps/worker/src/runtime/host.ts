import type { JournalWindow } from "../gateway-link/journal-window.ts";
import { trackGeneration } from "./text-generation.ts";
import { deliverThreadSecret } from "./session.ts";
import type {
  AgentToolResult,
  BlobChunk,
  Command,
  CodexVoiceCommand,
  InteractionResponse,
  ThreadEvent,
  ThreadLifecycle,
  ThreadSecretDelivery,
  WorkerConfig,
} from "@canopy/contracts";
import { applyWorkerConfig, type AppliedConfig, prepareSystemProbe } from "../config/remote.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import { Journal } from "../journal/index.ts";
import { CliTools } from "../cli-tools/index.ts";
import { CLIS, systemCliProbe } from "../cli-tools/discovery.ts";
import { installKind } from "@canopy/updater";
import { AttachmentError } from "../attachments/files.ts";
import { environmentReporter, WorkerAgentEnvironment } from "../agent-environment/index.ts";

import {
  successResult,
  CommandError,
  commandProvider,
  type CommandResultInit,
  type ConfigAppliedInit,
  type WorkerHostOptions,
} from "./host-types.ts";
import { HostState } from "./host-state.ts";
import { WorkerCliUsage } from "./cli-usage.ts";
import { HostContext } from "./host-context.ts";
import { resolveInteraction } from "./host-files.ts";
import { liveAutomationTool } from "./host-events.ts";
import { HeadTracker } from "../git/heads.ts";
import { recoverWorker } from "./recovery.ts";
import { WorkspaceCopies } from "../workspace-copy/index.ts";
import { ThreadTransfers } from "../thread-transfer/index.ts";
import { fileTransferOutput, threadTransferHost } from "./thread-transfer-host.ts";
import { AgentTools } from "../agent-tools/index.ts";
import { WorkerStorageCleanup } from "./storage-cleanup.ts";
import { HostPreviews } from "./host-previews.ts";
import { WorkerPreviewCleanup } from "./preview-cleanup.ts";
import { admittedThread, failedCommand, linkScoped, recordedResult, rememberSuccess } from "./command-policy.ts";
import { normalizeSandboxCommand, requireSandboxSupport } from "./sandbox-command.ts";
import { migrateCodexLogins } from "./codex-login-migration.ts";
import { foregroundWork, shutdownWorkerHost, workerUpdateWork, type WorkerStop } from "./update-shutdown.ts";
import { hasForegroundUpdateWork } from "../update-work.ts";
import { startsWorkerWork } from "@canopy/domain";

export type { WorkerHostOptions } from "./host-types.ts";
/**
 * Everything the worker does between the gateway link and the provider runtimes
 * (docs/worker-config.md, docs/codex-adapter.md). Used by main.ts and by integration tests.
 *
 * - Remote config: validated, applied per instance. Changed runtimes drain admitted turns and owned background
 *   tasks before replacement; new work waits for the latest snapshot. Codex has one app-server per instance,
 *   including instances without environment variables. Unchanged instances keep running.
 * - Commands: answered once; final results are remembered in the journal for redelivery.
 * - Events: journal first (inside the runtimes), then sent when the link is up.
 * - Interactions and replayable agent bus tool calls are re-sent after reconnect until answered.
 *   Pending show_images calls return a local error when the link drops.
 * - Model catalog: listed after every applied config (no model turn), sent as ModelCatalog and
 *   re-sent after a reconnect; ListModels lists again on request.
 * - Background tasks die with their provider process: after a crash (recover: worker_lost) or a runtime restart
 *   (worker_restart), the ones the journal still has open are closed as interrupted, with their end time. A graceful
 *   stop (shutdown) closes them as worker_shutdown while the link is still up and waits for the gateway's ack (flush),
 *   so the agent hears why (docs/execution.md, "Pobudka"). Turns of the previous process are settled too (recover).
 * - Running turns are reported in Hello (runningTurns): the gateway ends the ones it believes run here but
 *   do not; an interrupt for a turn that does not run here fails with TURN_NOT_RUNNING.
 * - Attachments (docs/protocol.md, "Załączniki"): a turn's files are fetched from the gateway (FetchBlob) into
 *   `<data_dir>/attachments/<thread>/<attachment>/` before the harness gets the turn.
 * - Images (docs/agent-bus.md, "view_image"): view_image runs here; every image a model saw gets a preview, sent
 *   to the gateway (BlobChunk) right before the event that shows it.
 */

export class WorkerHost {
  readonly previews: HostPreviews;
  readonly storage: WorkerStorageCleanup;
  readonly #previewCleanup: WorkerPreviewCleanup;
  readonly #copies: WorkspaceCopies;
  readonly #transfers: ThreadTransfers;
  readonly #commands = new Map<string, Promise<CommandResultInit | undefined>>();
  readonly secrets: HostState["secrets"];
  readonly cli: CliTools;
  readonly #cliUsage: WorkerCliUsage;
  readonly environment: WorkerAgentEnvironment;
  readonly #ctx: HostContext;
  get updateDraining(): boolean {
    return this.#ctx.state.updateDraining;
  }

  get memoryPressure(): boolean {
    return this.#ctx.state.memoryPressure;
  }
  get attachmentsRoot(): string {
    return this.#ctx.state.files.root;
  }
  /** Managed root of git worktrees (Hello.worktrees_root, docs/worktrees.md). */
  get worktreesRoot(): string {
    return this.#ctx.state.worktreeRoots.primary;
  }
  get config(): AppliedConfig | undefined {
    return this.#ctx.state.config;
  }
  constructor(options: WorkerHostOptions) {
    this.#copies = new WorkspaceCopies(options.dataDir);
    const state = new HostState(options);
    this.#cliUsage = new WorkerCliUsage(state);
    this.#previewCleanup = new WorkerPreviewCleanup(state);
    this.#ctx = new HostContext(state, {
      applyConfig: (message) => this.storage.use(() => this.#applyConfig(message, true)),
      sendPreviews: (link, event) => state.previews.sendEventPreviews(link, event),
      previewLocalSkill: (request) => this.environment.previewLocalSkill(request),
      stopThreadPreviews: (threadId) => this.previews.stopThread(threadId),
    });
    this.#transfers = new ThreadTransfers(threadTransferHost(this.#ctx));
    void this.#transfers.reconcile().catch(() => {});
    this.storage = new WorkerStorageCleanup(this.#ctx);
    this.secrets = state.secrets;
    state.heads = new HeadTracker((heads) => this.#ctx.ops.send({ case: "gitHeads", value: { heads } }));

    this.environment = new WorkerAgentEnvironment({
      homes: () => ({ dataDir: options.dataDir, deviceHomes: state.deviceHomes, config: state.config }),
      send: environmentReporter(() => state.link),
    });
    this.cli = this.#ctx.state.cli = new CliTools({
      dataDir: options.dataDir,
      probe: options.cliProbe ?? systemCliProbe(installKind() === "docker"),
      registry: state.acpRegistry,
      ...(options.cliCheckClock && { checkClock: options.cliCheckClock }),
      configured: () =>
        Object.fromEntries(
          CLIS.flatMap(({ name }) => {
            const path = state.received?.[name]?.executablePath;

            return path ? [[name, path]] : [];
          }),
        ),
      send: (report) => this.#ctx.ops.send({ case: "cliTools", value: report }),
      progress: (progress) => this.#ctx.ops.send({ case: "cliInstallProgress", value: progress }),
      busy: (provider, profile) => this.#cliUsage.busy(provider, profile),
      installed: async () => {
        if (this.#ctx.state.received) await this.#ctx.ops.probe();
      },
      log: (message) => this.#ctx.ops.log(message),
      ...(options.cliEnv && { env: options.cliEnv }),
    });
    state.agentTools = new AgentTools({
      dataDir: options.dataDir,
      readManualSecret: (threadId, requestId) => this.#ctx.state.secrets.readManualSecret(threadId, requestId),
      projectLogins: () => this.#ctx.state.secrets,
      ...(options.cliEnv && { env: options.cliEnv }),
      send: (report) => this.#ctx.ops.send({ case: "agentToolsReport", value: report }),
      progress: (progress) => this.#ctx.ops.send({ case: "agentToolProgress", value: progress }),
    });
    void state.agentTools
      .recover()
      .catch(() => this.#ctx.ops.log("Managed device cleanup is pending; it will retry before device automation"));
    const closed = (id: string) => this.threadClosed(id) || state.unloadingThreads.has(id);
    this.previews = new HostPreviews(state.agentTools, closed, this.#ctx.remoteDevices);
  }
  voice(command: CodexVoiceCommand, link: GatewayLink) {
    this.#ctx.state.voice.accept(this.#ctx, link, command);
  }

  setUpdateDraining(value: boolean): void {
    if (value) this.#ctx.state.voice.close();
    this.#ctx.state.updateDraining = value;
  }

  updateWork() {
    return workerUpdateWork(this.#ctx.state);
  }

  /** Desktop can restart once only background jobs remain. They stop on install, never during polling. */
  updateIdle(): boolean {
    return !hasForegroundUpdateWork(foregroundWork(this.#ctx.state));
  }

  attach(link: GatewayLink, delivery?: JournalWindow): void {
    if (this.#ctx.state.link && this.#ctx.state.link !== link) this.detach(this.#ctx.state.link);

    if (link.welcome.threadLifecycle) this.applyThreadLifecycle(link.welcome.threadLifecycle);
    this.#ctx.remoteDevices.attach(link);
    this.#ctx.state.agentTools.remoteDesktops.attach(link);
    this.previews.attach(link);
    this.#ctx.state.link = link;
    this.#ctx.state.delivery = delivery;
    this.storage.start();

    for (const report of this.#ctx.state.usage.values())
      if (report.configVersion === this.#ctx.state.config?.version)
        this.#ctx.ops.send({ case: "providerUsage", value: report });
    this.#ctx.state.markdownImages.resume();
    this.environment.refresh(true);

    for (const { request } of this.#ctx.state.interactions.values())
      this.#ctx.ops.send({ case: "interactionRequest", value: request });

    for (const { call } of this.#ctx.state.toolCalls.values())
      if (!liveAutomationTool(call)) this.#ctx.ops.send({ case: "agentToolCall", value: call });

    if (this.#ctx.state.catalog) this.#ctx.ops.send({ case: "modelCatalog", value: this.#ctx.state.catalog });
    this.#ctx.state.heads.snapshot();
    void this.#ctx.state.cli.report().catch(() => undefined);
    void this.#ctx.state.agentTools.report().catch(() => undefined);
  }

  threadClosed(threadId: string): boolean {
    return this.#ctx.state.closedThreads.has(threadId);
  }

  applyThreadLifecycle(state: ThreadLifecycle): void {
    const { closedThreads, unloadingThreads } = this.#ctx.state;
    const closed = new Set(state.closedThreadIds);
    const opened = new Set(state.openedThreadIds);

    if (state.replace) for (const id of closedThreads) if (!closed.has(id)) opened.add(id);

    for (const id of closed) {
      // Welcome, the registration snapshot and later reconnects may repeat the same closure.
      if (closedThreads.has(id) && !unloadingThreads.has(id)) continue;
      closedThreads.add(id);
      void this.#ctx.ops.releaseThread(id).catch(() => this.#ctx.ops.log("Thread resource cleanup will retry"));
    }

    for (const id of opened) {
      closedThreads.delete(id);
      void this.#ctx.ops.prepareThread(id).catch(() => {});
    }
  }

  detach(link: GatewayLink): void {
    if (!this.#ctx.ops.detachGateway(link)) return;
    this.#ctx.remoteDevices.detach(link);
    this.#ctx.state.agentTools.remoteDesktops.detach(link);

    this.#ctx.state.cancelLinkRequests();
    this.previews.detach(link);
    this.#ctx.state.imageExports.close();
    void this.#ctx.state.creativeRenders.close();
    void this.#ctx.ops.closeClones();
    void this.#ctx.ops.closeDirectories();
  }

  /** A chunk of an attachment the worker asked for (FetchBlob). */
  handleBlobChunk(chunk: BlobChunk): void {
    const fetch = this.#ctx.state.fetches.get(chunk.requestId);

    if (!fetch) return;

    if (chunk.error) {
      this.#ctx.state.fetches.delete(chunk.requestId);
      fetch.reject(new AttachmentError(`the gateway could not hand over the attachment: ${chunk.error}`, true));

      return;
    }

    fetch.chunks.push(chunk.data);

    if (!chunk.last) return;
    this.#ctx.state.fetches.delete(chunk.requestId);
    fetch.resolve(Buffer.concat(fetch.chunks));
  }

  /** Previews an event points to, sent on `link` before the event (journal resend after Welcome). */
  sendPreviews(link: GatewayLink, event: ThreadEvent, wait = false) {
    const { previews } = this.#ctx.state;

    return wait ? previews.writeEventPreviews(link, event) : previews.sendEventPreviews(link, event);
  }

  canSendEvent(event: ThreadEvent): boolean {
    return this.#ctx.state.markdownImages.canSend(event);
  }

  applySecretDelivery = (link: GatewayLink, delivery: ThreadSecretDelivery) =>
    deliverThreadSecret(this.#ctx, link, delivery);

  applyConfig(message: WorkerConfig): Promise<ConfigAppliedInit> {
    return this.storage.use(() => this.#applyConfig(message));
  }

  async #applyConfig(message: WorkerConfig, refresh = false): Promise<ConfigAppliedInit> {
    const state = this.#ctx.state;
    const stopped = { version: message.version, applied: false };

    // Checking the device can outlive a save. A refresh must never reinstall a removed instance or its environment.
    const stale = () => state.shuttingDown || state.closing || (refresh && state.received !== message);

    if (stale()) return stopped;
    const probe = state.options.probe ?? (await prepareSystemProbe(message, state.options.cliProbe));

    if (stale()) return stopped;
    const result = applyWorkerConfig(message, probe, this.#ctx.ops.homes());

    if (result.applied) {
      state.received = message;
      state.config = result.config;
      // Re-probing the same version can change the login or the set of available instances.
      state.catalog = undefined;

      const hasAcpProfiles = this.cli.configure(
        message.version,
        result.config.profiles,
        message.cliUpdateCheckMinutes ?? 360,
      );

      if (!refresh && (state.link || hasAcpProfiles)) void this.cli.report().catch(() => undefined);
      migrateCodexLogins(result.config, state.options.dataDir, state.deviceHomes.codex);
      this.environment.refresh();
      await this.#ctx.ops.reconcileRuntimes();

      for (const refresh of state.usageRefreshers.values()) refresh();
      void this.#ctx.ops.publishCatalog(message.version);
    }

    return result.report;
  }

  handleInteractionResponse(response: InteractionResponse): void {
    // Blob chunks arrive on this same link, so its reader must stay free.
    void resolveInteraction(this.#ctx, response);
  }

  handleAgentToolResult(result: AgentToolResult, link = this.#ctx.state.link): void {
    if (link === this.#ctx.state.link) this.#ctx.ops.toolResult(result);
  }

  /**
   * The command's result; undefined while the worker stops (shutdown): no answer, so the command stays in the
   * gateway's outbox and the next process gets it (an error would end e.g. a turn the next process can run).
   */
  async handleCommand(command: Command, link = this.#ctx.state.link): Promise<CommandResultInit | undefined> {
    // Pool operations and evaluations belong to the requesting link and never touch thread storage.
    if (command.kind.case === "dockerPool" || command.kind.case === "evaluateResearch")
      return this.#handleCommand(command, link);

    // Automation results never cross a link through a cached result or a pending promise.
    if (linkScoped(command)) return this.storage.use(() => this.#handleCommand(command, link));
    const pending = this.#commands.get(command.commandId);

    if (pending) return pending;

    const normalized = normalizeSandboxCommand(command);

    if ("failure" in normalized) return normalized.failure;
    command = normalized.command;

    const kind = command.kind;

    if (kind.case === "cancelTextGeneration") {
      this.#ctx.state.generationRequests.get(kind.value.commandId)?.abort();

      return { commandId: command.commandId, ok: true };
    }

    const thread = admittedThread(command);
    const current = thread ? this.#ctx.state.turnAdmissions.current(thread) : undefined;

    const execute = () => this.storage.use(() => this.#handleCommand(command, link, current));

    const result = (
      kind.case === "generateText"
        ? trackGeneration(
            this.#ctx.state.generationRequests,
            command.commandId,
            execute,
            kind.value.finishCheckDeadlineMs,
          )
        : execute()
    ).finally(() => this.#commands.delete(command.commandId));

    this.#commands.set(command.commandId, result);

    return result;
  }

  async #handleCommand(
    command: Command,
    link: GatewayLink | undefined,
    current?: () => boolean,
  ): Promise<CommandResultInit | undefined> {
    const known = await recordedResult(command, this.#ctx.state.options.runtime);

    if (known) return known;

    if (this.#ctx.state.shuttingDown) return undefined;

    if (await this.storage.rejects(command))
      return {
        commandId: command.commandId,
        ok: false,
        errorCode: "THREAD_PURGED",
        errorMessage: "Thread permanently purged",
      };

    // Leave new work unacknowledged in the durable gateway outbox until the update completes/restarts.
    const admission = startsWorkerWork(command.kind);

    if (admission && this.#ctx.state.updateDraining && command.kind.case !== "evaluateResearch") return undefined;
    const provider = admission ? commandProvider(command) : undefined;

    if (admission) this.#ctx.state.admitting++;

    const profile = provider ? this.#cliUsage.begin(provider, command) : undefined;

    try {
      if (admission) this.#ctx.state.requireMemoryForNewWork();

      // A CLI being installed: its new work waits for the install to end (docs/provider-cli.md).
      if (provider) await this.#ctx.state.cli.settled(provider, profile);
      requireSandboxSupport(command, this.#ctx.state.config?.profiles);

      if (current && !current())
        throw new CommandError("THREAD_CLOSED", "This command was cancelled while the thread was closing.", true);

      if (admission) this.#ctx.state.requireMemoryForNewWork();

      const output = await fileTransferOutput(this.#copies, this.#transfers, this.#ctx, command, link);

      const result = successResult(command.commandId, output);

      if (rememberSuccess(command)) await this.#remember(result);

      return result;
    } catch (error) {
      const failure = failedCommand(command, error instanceof Error ? error : new Error(String(error)), link);

      // The runtimes went down under it: the next process runs it.
      if (!failure || this.#ctx.state.shuttingDown || this.#ctx.state.closing) return undefined;

      if (failure.remember) await this.#remember(failure.result);

      return failure.result;
    } finally {
      if (admission) this.#ctx.state.admitting--;

      if (provider) this.#cliUsage.end(provider, profile);
    }
  }

  async close(): Promise<void> {
    const desktops = this.#ctx.state.agentTools.remoteDesktops.close();
    this.#ctx.state.voice.close();
    this.secrets.disableProjectTurns();
    await Promise.all([this.#ctx.state.voice.drain(), this.#ctx.state.creativeRenders.close(true)]);
    await Promise.all([this.#ctx.advisors.close(), this.#ctx.shells.close()]);
    await Promise.all([this.#ctx.remoteDevices.close(), desktops]);
    await this.#previewCleanup.stop();
    await this.storage.stop();
    await Promise.allSettled(this.#ctx.state.threadCleanup.values());
    await this.previews.close();
    await this.#ctx.ops.closeDirectories(true);
    this.#ctx.state.markdownImages.close();
    this.#ctx.state.imageExports.close();
    await this.#ctx.ops.closeClones();
    await this.#copies.close();
    this.#ctx.state.closing = true;
    this.#ctx.state.authAbort.abort();

    for (const run of this.#ctx.state.shellRuns.values()) run.controller.abort("worker_shutdown");
    await Promise.allSettled([...this.#ctx.state.shellRuns.values()].map((r) => r.pending));
    await this.#ctx.state.accounts.close();
    this.#ctx.ops.wakeRuntimes();
    await this.#ctx.state.runtimeReconcile;
    await Promise.all([this.#ctx.watchdogs.shutdown("worker_shutdown"), this.cli.close()]);
    this.environment.stop();
    this.#ctx.state.heads.close();

    try {
      await this.#ctx.ops.closeBots();

      for (const generation of this.#ctx.state.generations.keys()) generation.abort();
      await Promise.allSettled(this.#ctx.state.generations.values());

      for (const group of Array.from(this.#ctx.state.codex.keys())) await this.#ctx.ops.stopCodex(group);
      await this.#ctx.ops.closeCodexOrphans();

      for (const id of Array.from(this.#ctx.state.claude.keys())) await this.#ctx.ops.stopClaude(id);

      for (const handle of this.#ctx.state.acp.values()) await handle.close();
      this.#ctx.state.acp.clear();
      await Promise.allSettled(this.#commands.values());
    } finally {
      // Keep masking late provider output until its processes have stopped.
      try {
        await this.#ctx.state.agentTools.close();
      } finally {
        this.#ctx.state.secrets.close();
      }
    }
  }

  /**
   * Graceful stop (SIGTERM: restart, deploy): the provider runtimes stop and the background tasks they ran end as
   * interrupted with stop_reason worker_shutdown and their end time, journaled and sent while the link is up.
   * Updates close the link first and replay worker_update events when the replacement connects.
   * Commands after this find no runtime (not final: they wait for the next process). Returns how many tasks ended.
   */
  shutdown(mode: WorkerStop = "shutdown", disconnect?: () => void): Promise<number> {
    return shutdownWorkerHost(this.#ctx, () => this.close(), mode, disconnect);
  }

  /** Waits until the gateway acked every journaled event (or the time is up); true when nothing is left. */
  async flush(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
      const left = await this.#ctx.state.options.runtime.runPromise(Journal.use((j) => j.cursors()));

      if (left.length === 0) return true;

      if (Date.now() >= deadline || !this.#ctx.state.link) return false;
      await Bun.sleep(100);
    }
  }

  /**
   * At startup: turns and background tasks of the previous process are gone (docs/durability.md, 3.4;
   * docs/execution.md, "Trwałość"). Each open turn is settled from its harness's transcript (providers/reconcile.ts):
   * what the harness recorded but the previous process never forwarded is journaled, open items get their real end,
   * and the turn ends the way the harness ended it, else as interrupted by the system ("worker restarted mid-turn").
   * Their ends go through the journal like any event.
   */
  async recover(): Promise<{ turns: number; tasks: number; fromTranscript: number }> {
    const recovered = await recoverWorker(this.#ctx);
    await this.#ctx.state.options.runtime.runPromise(Journal.use((j) => j.recoverAdvisors()));
    await this.#previewCleanup.start();

    return recovered;
  }

  /** Active command/PID process watchdogs running on this worker (Hello.active_watchdog_ids). */
  activeWatchdogIds = (): string[] => this.#ctx.watchdogs.activeIds();

  /** Turns this process runs now (Hello.running_turns). */
  runningTurns(): { threadId: string; turnId: string }[] {
    return [...this.#ctx.state.running].map((key) => {
      const [threadId = "", turnId = ""] = key.split("/");

      return { threadId, turnId };
    });
  }

  async #remember(result: CommandResultInit): Promise<void> {
    await this.#ctx.state.options.runtime.runPromise(Journal.use((j) => j.rememberCommand(result)));
  }
}
