import { prepareThreadProvider } from "./provider-switch.ts";
import { requireNonBrowserThread } from "./browser-only.ts";
import { homedir } from "node:os";
import type { Command, CreativeEdit } from "@canopy/contracts";
import { isCreativePath, parseCreativeAction } from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { creativeEdit } from "../creative/edit-command.ts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS, ACP_REGISTRY_LIST_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import type { GatewayLink } from "../gateway-link/index.ts";
import { CliRefused } from "../cli-tools/index.ts";

import { CommandError, type CommandOutput } from "./host-types.ts";
import { importedCopyCommand } from "./import-commands.ts";
import { readImportLibraryItem } from "../import/library-read.ts";
import { readImportSecret } from "../import/library-secret.ts";
import { readImportPage } from "../import/pages.ts";
import { encodeImportImages } from "../import/t3-attachment-images.ts";
import type { HostContext } from "./host-context.ts";
import { providerAccounts } from "./account-commands.ts";
import { ProviderLogins } from "./provider-logins.ts";
import { withProcessPriority } from "@canopy/process-governor";
import { revealInFileManager } from "./reveal.ts";
import { isFileCommand, runFileCommand } from "./file-commands.ts";
import { ThreadDiffs } from "../files/thread-diff.ts";
import { ThreadDirectories } from "../files/thread-directory.ts";
import { ThreadHighlights } from "../files/thread-highlight.ts";
import { ThreadFilesWatcher } from "../files/thread-watch.ts";
import { agentToolsCommand } from "./agent-tools-commands.ts";
import { deviceArtifactCommand } from "../device-artifacts/index.ts";
import { dockerPoolCommand } from "./docker-pool.ts";
import { ResearchEvaluations } from "../autoresearch/index.ts";
import { updateTurnPermissions } from "./permission-commands.ts";
import { SkillInstallers } from "./skill-installers.ts";
import { runProjectAgentRoles } from "../project-agent-roles/catalog.ts";

export class CommandHandlers {
  readonly #logins: ProviderLogins;
  readonly #directories = new ThreadDirectories();
  readonly #diffs: ThreadDiffs;
  readonly #highlights = new ThreadHighlights();
  readonly #filesWatcher = new ThreadFilesWatcher();
  readonly #skillInstallers: SkillInstallers;
  readonly #research = new ResearchEvaluations();
  readonly #registryRequests = new Map<string, AbortController>();
  #registryClosed = false;
  constructor(readonly ctx: HostContext) {
    this.#logins = new ProviderLogins(ctx);
    this.#diffs = new ThreadDiffs(ctx.state.options.dataDir);
    this.#skillInstallers = new SkillInstallers(ctx.state.options.cliProbe?.home ?? homedir(), ctx.state.deviceHomes);
  }

  async rebindFileWatch(threadId: string, cwd: string) {
    await Promise.all([
      this.#filesWatcher.closeThread(threadId, cwd),
      this.ctx.state.creativeRenders.closeThread(threadId, cwd),
    ]);
  }

  closeDirectories(permanent = false) {
    this.#registryClosed ||= permanent;

    for (const controller of this.#registryRequests.values()) controller.abort();
    this.#filesWatcher.close();
    this.#highlights.close();

    return Promise.all([
      this.#directories.close(),
      this.#diffs.close(),
      this.#skillInstallers.closeAll(permanent),
      this.#research.close(permanent),
    ]);
  }

  async closeThreadResources(threadId: string): Promise<void> {
    this.#highlights.closeThread(threadId);
    await Promise.all([
      this.ctx.remoteDevices.closeThread(threadId),
      this.#filesWatcher.closeThread(threadId),
      this.#directories.closeThread(threadId),
      this.#diffs.closeThread(threadId),
      this.ctx.state.creativeRenders.closeThread(threadId),
    ]);
  }

  #checkFileThread(kind: Command["kind"]): void {
    if (
      (kind.case === "listThreadDirectory" && !kind.value.release) ||
      kind.case === "getThreadFileHighlight" ||
      kind.case === "creativeEdit" ||
      kind.case === "listThreadDiff" ||
      kind.case === "readThreadDiff" ||
      (kind.case === "watchThreadFiles" && !kind.value.release)
    ) {
      // Archive releases existing snapshots, but authorized read-only diff queries may reopen them.
      if (
        this.ctx.state.closedThreads.has(kind.value.threadId) &&
        kind.case !== "listThreadDiff" &&
        kind.case !== "readThreadDiff"
      )
        throw new CommandError(
          "THREAD_CLOSED",
          "This thread is archived or deleted. Unarchive or restore it to continue.",
          true,
        );

      if (this.ctx.state.unloadingThreads.has(kind.value.threadId))
        throw new CommandError(
          "THREAD_CLEANUP_PENDING",
          "This thread is still closing. Wait a moment, then try again.",
          false,
        );
    }
  }

  async #creativeEdit(request: CreativeEdit, link?: GatewayLink): Promise<CommandOutput> {
    const state = this.ctx.state;

    if (!link || link !== state.link || state.shuttingDown || state.closing)
      throw new CommandError("CREATIVE_DISCONNECTED", "Reconnect this computer to edit the preview.", false);

    if (!validExactThreadFilePath(request.path) || !isCreativePath(request.path))
      throw new CommandError("CREATIVE_PATH_INVALID", "Open a Creative preview in this workspace.", true);

    if (parseCreativeAction(request.actionJson).kind === "start") {
      if (state.options.fullAccess === false)
        throw new CommandError("FULL_ACCESS_DISABLED", "This worker does not allow full access.", false);

      requireNonBrowserThread(this.ctx, request.threadId);

      if (state.updateDraining) throw new CommandError("WORKER_DRAINING", "The worker is updating.", false);
      state.requireMemoryForNewWork();
      const current = state.nextWorkspaces.get(request.threadId) ?? state.cwds.get(request.threadId);

      if (current && current !== request.workspace)
        throw new CommandError("WORKTREE_CHANGED", "The thread changed folders. Reopen this preview.", true);
    }

    this.ctx.ops.checkCwd(request.workspace);

    return { creativeEdit: await creativeEdit(request, state.creativeRenders) };
  }

  async #diff(kind: Extract<Command["kind"], { case: "listThreadDiff" | "readThreadDiff" }>): Promise<CommandOutput> {
    this.ctx.ops.checkCwd(kind.value.workspace);

    return kind.case === "listThreadDiff"
      ? { threadDiff: await this.#diffs.list(kind.value) }
      : { threadDiffPage: await this.#diffs.read(kind.value) };
  }

  async #skillInstaller(
    kind: Extract<Command["kind"], { case: "skillInstaller" }>,
    link?: GatewayLink,
  ): Promise<CommandOutput> {
    if (!link || link !== this.ctx.state.link || this.ctx.state.shuttingDown || this.ctx.state.closing)
      throw new CommandError("SKILL_INSTALLER_DISCONNECTED", "Reconnect the computer to use the installer.", false);

    return { skillInstaller: await this.#skillInstallers.execute(kind.value) };
  }

  async #registry(
    kind: Extract<
      Command["kind"],
      { case: "listAcpRegistryAgents" | "installAcpRegistryAgent" | "cancelAcpRegistryRequest" }
    >,
    commandId: string,
    link?: GatewayLink,
  ): Promise<CommandOutput> {
    const state = this.ctx.state;

    if (!link || link !== state.link || state.shuttingDown || state.closing || this.#registryClosed)
      throw new CommandError("ACP_REGISTRY_DISCONNECTED", "Reconnect the worker to use the ACP registry.", false);

    if (kind.case === "cancelAcpRegistryRequest") {
      this.#registryRequests.get(kind.value.commandId)?.abort();

      return {};
    }

    const controller = new AbortController();
    this.#registryRequests.set(commandId, controller);

    const timeout =
      kind.case === "listAcpRegistryAgents" ? ACP_REGISTRY_LIST_TIMEOUT_MS : ACP_REGISTRY_INSTALL_TIMEOUT_MS;

    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);

    try {
      if (kind.case === "listAcpRegistryAgents")
        return { acpRegistryAgents: await state.acpRegistry.list(kind.value.query, signal) };

      return {
        installedAcpAgent: await state.acpRegistry.install(
          state.options.dataDir,
          kind.value.agentId,
          kind.value.version,
          signal,
        ),
      };
    } finally {
      this.#registryRequests.delete(commandId);
    }
  }

  async #exportThreadImage(kind: Extract<Command["kind"], { case: "exportThreadImage" }>): Promise<CommandOutput> {
    const { threadId, turnId } = kind.value;

    return {
      threadImageExport: await this.ctx.state.imageExports.execute(kind.value, {
        cwd: this.ctx.state.cwds.get(threadId) ?? "",
        attachments: this.ctx.state.files.threadDir(threadId),
        running: this.ctx.state.running.has(`${threadId}/${turnId}`),
      }),
    };
  }

  async execute(command: Command, link?: GatewayLink): Promise<CommandOutput> {
    const kind = command.kind;
    this.#checkFileThread(kind);

    if (kind.case === "dockerPool") return dockerPoolCommand(this.ctx.state, link, kind.value);

    if (kind.case === "evaluateResearch") return this.#research.execute(this.ctx, link, kind.value);

    if (kind.case === "startWatchdog") return { watchdogStarted: await this.ctx.watchdogs.start(kind.value) };

    if (kind.case === "stopWatchdog") {
      await this.ctx.watchdogs.stop(kind.value);

      return {};
    }

    if (kind.case === "remoteDevice") return { remoteDevice: await this.ctx.remoteDevices.execute(kind.value, link) };

    if (kind.case === "deviceArtifact") {
      if (!link || !this.ctx.remoteDevices.connected(link))
        throw new CommandError("REMOTE_DEVICE_DISCONNECTED", "The device transfer connection changed.", false);

      return deviceArtifactCommand(this.ctx, kind.value, link);
    }

    if (
      kind.case === "listAcpRegistryAgents" ||
      kind.case === "installAcpRegistryAgent" ||
      kind.case === "cancelAcpRegistryRequest"
    )
      return this.#registry(kind, command.commandId, link);

    if (kind.case === "skillInstaller") return this.#skillInstaller(kind, link);

    if (kind.case === "exportThreadImage") return this.#exportThreadImage(kind);

    if (kind.case === "listDirectory") return this.ctx.ops.listDirectory(kind.value.path);

    if (kind.case === "listThreadDirectory") {
      this.ctx.ops.checkCwd(kind.value.workspace);

      return { threadDirectory: await this.#directories.list(kind.value) };
    }

    if (kind.case === "listThreadDiff" || kind.case === "readThreadDiff") return this.#diff(kind);

    if (kind.case === "getThreadFileHighlight") {
      this.ctx.ops.checkCwd(kind.value.workspace);

      return { threadFileHighlight: await this.#highlights.read(kind.value) };
    }

    if (kind.case === "watchThreadFiles") {
      if (!kind.value.release) this.ctx.ops.checkCwd(kind.value.workspace);
      await this.#filesWatcher.watch(kind.value, (value) => this.ctx.ops.send({ case: "threadFilesUpdate", value }));

      return {};
    }

    if (isFileCommand(kind)) return runFileCommand(this.ctx, kind);

    if (kind.case === "creativeEdit") return this.#creativeEdit(kind.value, link);

    if (kind.case === "projectAgentRoles") return runProjectAgentRoles(kind.value, this.ctx.ops.checkCwd);

    if (kind.case === "getProviderAccounts")
      return {
        providerAccounts: await withProcessPriority(kind.value.refresh ? "user" : "background", () =>
          providerAccounts(this.ctx, kind.value),
        ),
      };

    if (kind.case === "listGitRefs") return this.ctx.ops.listGitRefs(kind);

    if (kind.case === "getThreadGitStatus") return this.ctx.ops.getThreadGitStatus(kind);

    if (kind.case === "pullThreadOrigin") return this.ctx.ops.pullThreadOrigin(kind);

    if (kind.case === "switchThreadBranch") return this.ctx.ops.switchThreadBranch(kind);

    if (kind.case === "readWorkspaceOrigin") return this.ctx.ops.readWorkspaceOrigin(kind);

    if (kind.case === "readGitPrContext") return this.ctx.ops.readGitPrContext(kind);

    if (kind.case === "initRepository") return this.ctx.ops.initRepository(kind);

    if (kind.case === "cloneRepository") return this.ctx.ops.cloneRepository(kind, command.commandId);

    if (kind.case === "cancelCloneRepository") return this.ctx.ops.cancelCloneRepository(kind.value.commandId);

    if (kind.case === "createWorktree") return this.ctx.ops.createWorktree(kind, command.commandId);

    if (kind.case === "renameWorktreeBranch") return this.ctx.ops.renameWorktreeBranch(kind);

    if (kind.case === "scanWorktrees") return this.ctx.ops.scanWorktrees(kind);

    if (kind.case === "failedWorktreeCleanup") return this.ctx.ops.failedWorktreeCleanup(kind, link);

    if (kind.case === "cleanupRemovedBranch") return this.ctx.ops.cleanupRemovedBranch(kind);

    if (kind.case === "removeWorktree") return this.ctx.ops.removeWorktree(kind, command.commandId);

    if (kind.case === "revealWorktree") return this.ctx.ops.revealWorktree(kind);

    if (kind.case === "revealPath") {
      this.ctx.ops.checkCwd(kind.value.path);
      await revealInFileManager(kind.value.path);

      return {};
    }

    if (kind.case === "scanImportSources") {
      // Older gateways sent an empty list and can only store the three original source types.
      const { agentClis: sources, configVersion } = kind.value;

      if (configVersion !== undefined && configVersion !== this.ctx.state.config?.version)
        throw new CommandError("IMPORT_CONFIG_CHANGED", "The worker configuration changed. Scan again.", true);

      const importScan = await this.ctx.state.imports.scan(sources.length ? sources : ["claude", "codex", "grok"]);

      if (!sources.length)
        for (const item of importScan.library)
          if (item.agentCli === "grok" && item.kind === "instruction" && !item.reason)
            item.reason = "Update the gateway to save these instructions in the library.";

      return { importScan };
    }

    if (kind.case === "readImportSecret") return { importSecret: readImportSecret(this.ctx.state.imports, kind.value) };

    if (kind.case === "readImportLibraryItem")
      return { importLibraryContent: readImportLibraryItem(this.ctx.state.imports, kind.value) };

    if (kind.case === "previewLocalSkill") {
      if (!this.ctx.ops.previewLocalSkill || (link && link !== this.ctx.state.link))
        throw new CommandError(
          "LOCAL_SKILL_UNAVAILABLE",
          "The computer connection changed. Refresh and try again.",
          false,
        );

      return { localSkillPreview: this.ctx.ops.previewLocalSkill(kind.value) };
    }

    if (kind.case === "readImportPage")
      return {
        importPage: await encodeImportImages(
          readImportPage(this.ctx.state.imports, kind.value),
          kind.value.includeAttachments,
        ),
      };

    if (kind.case === "adoptImportedSession" || kind.case === "removeImportedCopy")
      return importedCopyCommand(this.ctx, kind);

    if (kind.case === "installCli") {
      try {
        await this.ctx.state.cli.start(kind.value);
      } catch (error) {
        throw error instanceof CliRefused ? new CommandError(error.code, error.message, false) : error;
      }

      return {};
    }

    if (kind.case === "installAgentTool" || kind.case === "probeAgentTools" || kind.case === "runAgentTool")
      return agentToolsCommand(this.ctx, kind, command.commandId, link);

    if (kind.case === "unloadThread") return this.ctx.ops.unloadThread(kind);

    if (kind.case === "interruptBotTurn") return this.ctx.ops.interruptBotTurn(kind.value);

    if (kind.case === "interruptTurn") return this.ctx.ops.interruptTurn(kind);

    return this.#executeConfigured(command);
  }

  async #executeConfigured({ kind, commandId }: Command): Promise<CommandOutput> {
    const config = this.ctx.state.config;

    if (!config) throw new CommandError("WORKER_NOT_CONFIGURED", "the worker has no configuration yet", false);

    switch (kind.case) {
      case "runBotTurn":
        return this.ctx.ops.runBotTurn(kind.value, commandId);
      case "steerBotTurn":
        return this.ctx.ops.steerBotTurn(kind.value);
      case "botFile":
        return this.ctx.ops.botFile(kind.value);
      case "createThread":
        return this.ctx.ops.createThread(kind);
      case "prepareThreadProvider":
        return prepareThreadProvider(this.ctx, kind.value);
      case "rewindThread":
        return this.ctx.ops.rewindThread(kind.value);
      case "startTurn":
        return this.ctx.ops.startTurn(kind, commandId);
      case "steerTurn":
        return this.ctx.ops.steerTurn(kind, commandId);
      case "updateTurnPermissions":
        return updateTurnPermissions(this.ctx, kind.value);
      case "listModels":
        return this.ctx.ops.listModelsCommand(kind);
      case "generateText":
        return this.ctx.ops.generateText(kind, config, commandId);
      case "probeProviders":
        return this.ctx.ops.probeProviders(kind.value.checkCliUpdates);
      case "startLogin":
        return { login: await this.#logins.start(kind.value.provider, kind.value.profileId) };
      case "completeLogin":
        this.#logins.complete(kind.value);

        return {};
      case "logoutProvider":
        await this.#logins.logout(kind.value);

        return {};
      case "listMentionCatalog":
        return this.ctx.ops.listMentionCatalog(kind);
      case "searchFiles":
        return this.ctx.ops.searchFiles(kind);
      case "setGoal":
        return this.ctx.ops.setGoal(kind, commandId);
      case "stopTask":
        return this.ctx.ops.stopTask(kind);
      default:
        throw new CommandError("UNIMPLEMENTED", `${kind.case ?? "empty"} is not supported by this worker yet`, true);
    }
  }
}
