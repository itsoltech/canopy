import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import {
  AgentTool,
  AgentToolInstallStatusSchema,
  type AgentToolInstallStatus,
  type AgentToolSessionDefaults,
  type AgentToolProgress,
  type InstallAgentTool,
  type RunAgentTool,
} from "@canopy/contracts";
import { installEnv, redactLine } from "../cli-tools/installer.ts";
import { agentToolInfo, agentToolPlatformSupported, type AgentToolProbe } from "./probe.ts";
import { AGENT_TOOL_SPECS, agentToolSpec } from "./specs.ts";
import { runAgentToolOperation } from "./operations.ts";
import { toolArgv, toolEnvironment, type ToolEnv } from "./paths.ts";
import { agentToolOperationArgs, validateAgentToolCommand } from "./argv.ts";
import { installAgentTool, prepareAgentToolInstall, type AgentToolInstallInput } from "./install.ts";
import { agentToolSession } from "./scope.ts";
import { BotAutomation, botSession } from "./bot-automation.ts";
import { resetBrowser } from "./browser-reset.ts";
import { BrowserHandoffs } from "./browser-handoff.ts";
import { closeLoginBrowsers, configureBrowserLogins } from "./browser-login-sessions.ts";
import { AgentToolDiscoveryCache } from "./cache.ts";
import { AgentToolLifecycle } from "./lifecycle.ts";
import { AgentToolCleanup, closeBrowserSession, drainCleanup } from "./cleanup.ts";
import { DeviceAutomation } from "./device-automation.ts";
import { windowsInput } from "../agent-tools-mcp/windows-input.ts";
import { DesktopCursors } from "./desktop-cursor.ts";
import { macSessionReader } from "./mac-session.ts";
import { DesktopPointerPresentation } from "./desktop-pointer.ts";
import type { DesktopTarget } from "./desktop-window.ts";
import { BrowserLaunches } from "./browser-launches.ts";
import { browserDefaultsInitializer, settleBrowserOperation } from "./browser-defaults.ts";
import { browserServer } from "./browser-server.ts";

import {
  AgentToolRefused,
  agentProbeOptions,
  availableAgentTools,
  deliver,
  localMcpName,
  withDeviceInventory,
  type AgentToolsOptions,
  type LocalAgentToolMcpServer,
  type ReportInit,
} from "./reports.ts";

export { AgentToolRefused, localMcpName, type AgentToolsOptions, type LocalAgentToolMcpServer } from "./reports.ts";

export class AgentTools {
  readonly browserHandoffs: BrowserHandoffs;
  readonly #options: AgentToolsOptions;
  readonly #status = new Map<AgentTool, AgentToolInstallStatus>();
  readonly #installing = new Map<AgentTool, Promise<void>>();
  readonly #cache = new AgentToolDiscoveryCache();
  readonly #lifecycle = new AgentToolLifecycle();
  readonly #devices: DeviceAutomation;
  readonly #bots: BotAutomation;
  readonly #desktopCursors: DesktopCursors;
  readonly #probeOptions = (): AgentToolProbe => agentProbeOptions(this.#options);
  readonly #cleanup = new AgentToolCleanup(this.#probeOptions);
  #last: ReportInit | undefined;
  #installRevision = 0;
  #browserExecutable: string | undefined;
  readonly #browsers: BrowserLaunches;

  constructor(options: AgentToolsOptions) {
    this.#options = options;
    const readSession = options.macSessionReader ?? macSessionReader(options.probe?.platform);
    this.#browsers = new BrowserLaunches(this.#probeOptions, readSession);
    this.#desktopCursors = new DesktopCursors(
      options.desktopPointer ?? new DesktopPointerPresentation(options.dataDir),
      readSession,
    );
    this.#devices = new DeviceAutomation(options.dataDir, this.#probeOptions, () => {
      const report = this.#last;

      if (report) void deliver(() => this.#publishInventory(report));
    });
    this.#bots = new BotAutomation(options, this.#devices, (tool) => this.#installing.has(tool));
    this.browserHandoffs = new BrowserHandoffs(options.dataDir, readSession);
    configureBrowserLogins(options.dataDir, options.projectLogins);
  }

  get last(): ReportInit | undefined {
    return this.#last;
  }

  async report(): Promise<ReportInit> {
    const revision = this.#installRevision;
    this.#devices.inventory.clearCache();

    const found = await Promise.all(
      AGENT_TOOL_SPECS.map(({ tool }) =>
        this.#cache.discover(agentToolSpec(tool, this.#options.dataDir), this.#probeOptions(), {}, "refresh"),
      ),
    );

    // A concurrent install can finish while another tool is still being probed.
    if (revision !== this.#installRevision) return this.report();

    this.#browserExecutable = found.find((item) => item.spec.tool === AgentTool.BROWSER)?.browserExecutable;

    const report: ReportInit = {
      tools: found.map((item) => agentToolInfo(item, this.#status.get(item.spec.tool))),
      os: this.#options.probe?.platform ?? process.platform,
      arch: this.#options.probe?.arch ?? process.arch,
      checkedAt: timestampNow(),
    };

    this.#last = report;
    await deliver(() => this.#options.send(report));
    await deliver(() => this.#publishInventory(report));

    return this.#last;
  }

  async #publishInventory(report: ReportInit): Promise<void> {
    const updated = await withDeviceInventory(report, (signal) => this.deviceInventory(signal));

    if (!updated || this.#last !== report || this.#status.get(AgentTool.DEVICE)?.state === "running") return;
    this.#last = updated;
    await this.#options.send(updated);
  }

  deviceInventory(signal: AbortSignal) {
    return this.#devices.inventory.read(signal);
  }

  currentDevice(threadId: string) {
    return this.#devices.current(threadId);
  }

  deviceLeaseSignal(threadId: string) {
    return this.#devices.leaseSignal(threadId);
  }

  touchRemoteDevice(threadId: string, deviceId: string) {
    return this.#devices.touch(threadId, deviceId);
  }

  releaseRemoteDevice(threadId: string) {
    return this.#devices.release(threadId);
  }

  acquireRemoteDevice(
    threadId: string,
    target: { id: string; platform: string; kind: string },
    boot: boolean,
    timeoutMs: number,
    signal: AbortSignal,
  ) {
    this.#lifecycle.assertOpen(threadId);

    return this.#devices.acquire(threadId, target, boot, timeoutMs, signal);
  }

  /** Ready local MCP servers for a gateway-approved ThreadSpec snapshot. */
  localMcpServers(
    tools: readonly AgentTool[],
    threadId?: string,
    defaults?: AgentToolSessionDefaults,
    allowSecrets = true,
    browserOnly = false,
  ): LocalAgentToolMcpServer[] {
    if (threadId && this.#lifecycle.isClosed(threadId)) return [];
    const env = toolEnvironment(this.#probeOptions().env ?? process.env);

    const available = availableAgentTools(this.#last, this.#status);

    return [...new Set(tools)].flatMap((tool) => {
      const path = available.get(tool);

      if (!path) return [];

      try {
        const session = threadId ? agentToolSession(threadId) : "";
        const scope = session && tool !== AgentTool.DEVICE ? ["--session", session] : [];
        const headed = session && tool === AgentTool.DESKTOP && defaults?.desktop?.allowPhysicalInput;
        const browserProfile = session && tool === AgentTool.BROWSER ? ["--tools", "core,tabs"] : [];

        const argv = [...scope, ...(headed ? ["--headed"] : []), "mcp", ...browserProfile];
        const [command, ...args] = toolArgv(path, argv, env);

        return command
          ? [
              {
                name: localMcpName(tool),
                ...(session &&
                  tool === AgentTool.DESKTOP && {
                    openInput: windowsInput(),
                    configure: (nativeEnv: ToolEnv) =>
                      this.#desktopCursors.configure(session, nativeEnv, Boolean(headed), this.#lifecycle),
                  }),
                ...(session &&
                  tool === AgentTool.DEVICE && { managed: this.#devices.managed(session, defaults?.device) }),
                command,
                args,
                ...(session && { scope: { tool, session, ...(defaults && { defaults }) } }),
                ...(threadId &&
                  tool === AgentTool.BROWSER &&
                  browserServer(
                    this.#options,
                    this.browserHandoffs,
                    path,
                    env,
                    threadId,
                    this.#browsers.resolve(session, this.#browserExecutable, defaults?.browser?.showWindow),
                    defaults?.browser,
                    allowSecrets,
                    browserOnly,
                  )),
                ...(session && tool === AgentTool.DEVICE && { env: { AGENT_DEVICE_SESSION: session } }),
              },
            ]
          : [];
      } catch {
        return [];
      }
    });
  }

  async probe(): Promise<ReportInit> {
    return this.report();
  }

  async install(command: InstallAgentTool): Promise<void> {
    if (this.#installing.has(command.tool))
      throw new AgentToolRefused(
        "AGENT_TOOL_INSTALL_RUNNING",
        `${agentToolSpec(command.tool).label} is already being installed`,
      );

    const input = prepareAgentToolInstall(command, this.#options, this.#last);
    this.#status.set(
      command.tool,
      create(AgentToolInstallStatusSchema, {
        installId: command.installId,
        state: "running",
        targetVersion: input.spec.version,
        startedAt: timestampNow(),
      }),
    );
    const task = this.#runInstall(input);
    this.#installing.set(command.tool, task);
    void task.then(
      () => this.#installing.delete(command.tool),
      () => this.#installing.delete(command.tool),
    );
    const report = this.#last;

    if (command.tool === AgentTool.DEVICE) this.#devices.inventory.invalidate();

    if (report) {
      for (const tool of report.tools ?? []) {
        if (tool.tool === command.tool) {
          tool.ready = false;
          delete tool.deviceInventory;
          tool.install = this.#status.get(command.tool);
        }
      }

      await deliver(() => this.#options.send(report));
    }
  }

  async #runInstall(input: Omit<AgentToolInstallInput, "emit">): Promise<void> {
    const { command, env } = input;
    const status = this.#status.get(command.tool);

    if (!status) return;
    const { secrets } = installEnv(env);

    try {
      await installAgentTool({
        ...input,
        emit: (line) =>
          deliver(() => this.#options.progress({ installId: command.installId, tool: command.tool, lines: [line] })),
      });
      status.state = "succeeded";
    } catch (error) {
      status.state = "failed";
      status.error = redactLine(
        error instanceof Error ? error.message : "Automation tool installation failed",
        secrets,
      );
    }

    status.finishedAt = timestampNow();
    this.#installRevision++;
    this.#cache.invalidate(command.tool);

    if (command.tool === AgentTool.DEVICE) this.#devices.inventory.invalidate();
    await deliver(() => this.report().then(() => undefined));
  }

  /** Archive/unload fences admission immediately and drains native operations before closing their sessions. */
  fenceThread(threadId: string): void {
    this.#lifecycle.fence(threadId);
    this.#devices.fence(threadId);

    try {
      this.#desktopCursors.end(agentToolSession(threadId));
    } catch {
      // The draining close retries preference removal. Fencing must still release the thread's other resources.
    }
  }

  closeThread(threadId: string): Promise<void> {
    this.#devices.fence(threadId);

    return this.#lifecycle.close(threadId, async () => {
      const session = agentToolSession(threadId);

      try {
        this.#desktopCursors.end(session);
      } finally {
        await this.#cleanup.close(session);

        await this.browserHandoffs.archive(session, () => closeBrowserSession(this.#probeOptions(), session));
        this.#browsers.forget(session);
        await this.#devices.release(threadId);
      }
    });
  }

  async threadOpened(threadId: string): Promise<void> {
    await this.#lifecycle.open(threadId);

    if (!this.#lifecycle.isClosed(threadId)) this.#devices.open(threadId);
  }

  async run(command: RunAgentTool): Promise<Awaited<ReturnType<typeof runAgentToolOperation>>> {
    if (botSession(command.session)) return this.#bots.run(command);

    return this.#lifecycle.run(command.session, () => {
      if (command.operation === "reset-browser")
        return resetBrowser(command, this.browserHandoffs, this.#browsers, this.#probeOptions());

      if (command.tool !== AgentTool.BROWSER) return this.#run(command);

      return this.browserHandoffs.run(agentToolSession(command.session), () => this.#run(command));
    });
  }

  async #run(command: RunAgentTool): Promise<Awaited<ReturnType<typeof runAgentToolOperation>>> {
    const spec = agentToolSpec(command.tool, this.#options.dataDir);
    agentToolOperationArgs(command, "screenshot.png");

    if (this.#installing.has(command.tool))
      throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", `${spec.label} is being installed`);
    const found = await this.#cache.discover(spec, this.#probeOptions(), command);

    if (!found.installed) throw new AgentToolRefused("AGENT_TOOL_NOT_INSTALLED", `${spec.label} is not installed`);

    if (!found.ready) throw new AgentToolRefused("AGENT_TOOL_NOT_READY", found.detail);
    this.#lifecycle.assertOpen(command.session);

    try {
      const session = agentToolSession(command.session);
      const env = this.#probeOptions().env ?? process.env;

      if (command.tool === AgentTool.DESKTOP)
        await this.#desktopCursors.prepareCli(session, found.path, toolEnvironment(env), AbortSignal.timeout(5_000));

      const launch =
        command.tool === AgentTool.BROWSER
          ? this.#browsers.resolve(session, found.browserExecutable, command.showBrowserWindow)
          : undefined;

      if (launch && command.operation !== "close") await settleBrowserOperation(found.path, env, session, launch);

      const run = () =>
        runAgentToolOperation(command, found.path, env, () => this.#lifecycle.assertOpen(command.session), launch);

      return command.tool === AgentTool.DEVICE
        ? await this.#devices.use(command, AbortSignal.timeout(60_000), run)
        : await run();
    } catch (error) {
      this.#cache.invalidate(command.tool);
      throw error;
    }
  }

  /** Recover managed devices, bot sessions and browsers holding login values after a crash. */
  async recover(): Promise<void> {
    await drainCleanup([
      this.#devices.recover(),
      this.#bots.recover(),
      closeLoginBrowsers((session) => closeBrowserSession(this.#probeOptions(), session), true),
    ]);
  }

  async close(): Promise<void> {
    this.browserHandoffs.close();
    this.#desktopCursors.close();

    try {
      await drainCleanup([
        this.#bots.close(),
        closeLoginBrowsers((session) => closeBrowserSession(this.#probeOptions(), session), false),
      ]);
    } finally {
      await this.#devices.close();
    }
  }

  /** Preview backends resolve once, then retain this pinned runtime until their lease ends. */
  async resolvePreviewScope(scope: RunAgentTool, defaults?: AgentToolSessionDefaults) {
    if (botSession(scope.session)) throw new Error("Bot previews use one-shot screenshots.");

    return this.#lifecycle.run(scope.session, () => this.#resolvePreviewScope(scope, defaults));
  }

  async #resolvePreviewScope(scope: RunAgentTool, defaults?: AgentToolSessionDefaults) {
    const desktopDefaultApp =
      scope.tool === AgentTool.DESKTOP && !scope.app && !scope.windowId ? defaults?.desktop?.app : undefined;

    validateAgentToolCommand(desktopDefaultApp ? { ...scope, app: desktopDefaultApp } : scope);
    const spec = agentToolSpec(scope.tool, this.#options.dataDir);

    if (this.#installing.has(scope.tool))
      throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", `${spec.label} is being installed`);
    const session = agentToolSession(scope.session);
    const probe = this.#probeOptions();
    const pinned = scope.tool === AgentTool.BROWSER && Boolean(this.#browsers.pinned(session));
    const found = await this.#cache.preview(spec, probe, session, pinned);

    // Device discovery can require a selector; its catalog must remain reachable before a target is chosen.
    const supported = agentToolPlatformSupported(probe.platform ?? process.platform, probe.arch ?? process.arch);

    if (
      !found.ready &&
      !(scope.tool === AgentTool.DEVICE && found.installed && found.version === spec.version && supported)
    )
      throw new AgentToolRefused("AGENT_TOOL_NOT_READY", found.detail);
    this.#lifecycle.assertOpen(scope.session);
    const source = probe.env ?? process.env;
    const { secrets } = installEnv(source);

    const launch =
      scope.tool === AgentTool.BROWSER
        ? this.#browsers.resolve(session, found.browserExecutable, defaults?.browser?.showWindow)
        : undefined;

    // Preview can stream or close a tab before its first open. Respect a surviving Chrome after restart.
    const env: NodeJS.ProcessEnv = launch
      ? await settleBrowserOperation(found.path, source, session, launch)
      : toolEnvironment(source);

    this.#lifecycle.assertOpen(scope.session);

    return {
      ...(scope.tool === AgentTool.DESKTOP && {
        desktopDefaultApp,
        desktopTarget: () => this.#desktopCursors.targets.current(session),
        desktopObservation: () => this.#desktopCursors.targets.observation(session),
        watchDesktopTarget: (signal: AbortSignal, changed: () => void) =>
          this.#desktopCursors.targets.watch(session, signal, changed),
        missingDesktopTarget: (target: DesktopTarget) => this.#desktopCursors.targets.missing(session, target),
        desktopCursor: () => this.#desktopCursors.current(session),
        missingCursorWindow: (actionId: string) => this.#desktopCursors.missingWindow(session, actionId),
        prepareDesktopInput: (signal: AbortSignal) =>
          this.#lifecycle.run(session, () => this.#desktopCursors.prepareCli(session, found.path, env, signal)),
      }),
      ...(scope.tool === AgentTool.DEVICE && {
        devicePlatform: this.currentDevice(scope.session)?.platform ?? defaults?.device?.platform ?? "",
        canPreviewDevice: (deviceId: string, platform: string) =>
          this.#devices.canPreview(scope.session, deviceId, platform),
      }),
      useDevice: <T>(signal: AbortSignal, work: () => Promise<T>) =>
        this.#devices.use(scope, signal, work, defaults?.device),
      ...(launch && {
        initializeBrowser: browserDefaultsInitializer(found.path, env, session, defaults?.browser, launch),
      }),
      executable: found.path,
      env,
      scope,
      redact: (detail: string) => redactLine(detail, secrets),
    };
  }
}

export { AgentTool, type AgentToolProgress, type RunAgentTool };
