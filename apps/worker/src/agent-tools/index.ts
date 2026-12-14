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
import { executablePaths, resolveLauncher, toolArgv, toolEnvironment, type ToolEnv } from "./paths.ts";
import { agentToolOperationArgs, validateAgentToolCommand } from "./argv.ts";
import { installAgentTool } from "./install.ts";
import { agentToolSession } from "./scope.ts";
import { forgetSessionLogins, sessionMarked } from "./browser-logins.ts";
import { closeLoginBrowsers, configureBrowserLogins, loginAccess } from "./browser-login-sessions.ts";
import { AgentToolDiscoveryCache } from "./cache.ts";
import { AgentToolLifecycle } from "./lifecycle.ts";
import { AgentToolCleanup, closeBrowserSession } from "./cleanup.ts";
import { DeviceAutomation } from "./device-automation.ts";
import { windowsInput } from "../agent-tools-mcp/windows-input.ts";
import { DesktopCursors } from "./desktop-cursor.ts";
import { macSessionReader } from "./mac-session.ts";
import { DesktopPointerPresentation } from "./desktop-pointer.ts";
import type { DesktopTarget } from "./desktop-window.ts";
import { browserDefaultsInitializer } from "./browser-defaults.ts";
import { BrowserMcp } from "./browser-mcp.ts";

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
  readonly #options: AgentToolsOptions;
  readonly #status = new Map<AgentTool, AgentToolInstallStatus>();
  readonly #installing = new Map<AgentTool, Promise<void>>();
  readonly #cache = new AgentToolDiscoveryCache();
  readonly #lifecycle = new AgentToolLifecycle();
  readonly #devices: DeviceAutomation;
  readonly #desktopCursors: DesktopCursors;
  readonly #cleanup = new AgentToolCleanup(() => this.#probeOptions());
  #last: ReportInit | undefined;

  constructor(options: AgentToolsOptions) {
    this.#options = options;
    this.#desktopCursors = new DesktopCursors(
      options.desktopPointer ?? new DesktopPointerPresentation(options.dataDir),
      macSessionReader(options.probe?.platform),
    );
    this.#devices = new DeviceAutomation(
      options.dataDir,
      () => this.#probeOptions(),
      () => {
        const report = this.#last;

        if (report) void deliver(() => this.#publishInventory(report));
      },
    );
    configureBrowserLogins(options.dataDir, options.projectLogins);
  }

  get last(): ReportInit | undefined {
    return this.#last;
  }

  #probeOptions(): AgentToolProbe {
    return agentProbeOptions(this.#options);
  }

  async report(): Promise<ReportInit> {
    this.#devices.inventory.clearCache();

    const found = await Promise.all(
      AGENT_TOOL_SPECS.map((spec) => this.#cache.discover(spec, this.#probeOptions(), {}, true)),
    );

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

        const [command, ...args] = toolArgv(
          path,
          [...scope, ...(headed ? ["--headed"] : []), "mcp", ...browserProfile],
          env,
        );

        const readSecret = this.#options.readManualSecret;
        const logins = threadId ? loginAccess(this.#options.projectLogins, threadId) : undefined;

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
                ...(session &&
                  tool === AgentTool.BROWSER &&
                  threadId && {
                    prepare: browserDefaultsInitializer(path, env, session, defaults?.browser),
                    configure: (nativeEnv: ToolEnv) => ({
                      prepare: browserDefaultsInitializer(path, nativeEnv, session, defaults?.browser),
                      managed: new BrowserMcp(
                        path,
                        nativeEnv,
                        session,
                        readSecret && ((id) => readSecret(threadId, id)),
                        logins,
                        allowSecrets,
                      ),
                    }),
                  }),
                ...(session &&
                  tool !== AgentTool.DESKTOP && {
                    env:
                      tool === AgentTool.BROWSER
                        ? { AGENT_BROWSER_SESSION: session }
                        : { AGENT_DEVICE_SESSION: session },
                  }),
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
    const spec = agentToolSpec(command.tool);
    const probe = this.#probeOptions();
    const env = probe.env ?? process.env;
    const platform = probe.platform ?? process.platform;

    if (this.#installing.has(command.tool))
      throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", `${spec.label} is already being installed`);

    if (command.version && command.version !== spec.version)
      throw new AgentToolRefused("INVALID_VERSION", `${spec.label} is pinned to ${spec.version}`);

    if (!command.installId) throw new AgentToolRefused("INVALID_COMMAND", "install_id missing");

    if (!agentToolPlatformSupported(platform, probe.arch ?? process.arch))
      throw new AgentToolRefused(
        "UNSUPPORTED_PLATFORM",
        "Automation tools are not supported on this operating system or architecture",
      );
    const npmPath = executablePaths("npm", env, platform, probe.which)[0];
    const npm = npmPath ? resolveLauncher(npmPath, "npm") : "";

    if (!npm) throw new AgentToolRefused("NPM_NOT_FOUND", "npm is required to install automation tools");
    this.#status.set(
      command.tool,
      create(AgentToolInstallStatusSchema, {
        installId: command.installId,
        state: "running",
        targetVersion: spec.version,
        startedAt: timestampNow(),
      }),
    );
    const task = this.#runInstall(command, npm, env, platform);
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

  async #runInstall(command: InstallAgentTool, npm: string, env: ToolEnv, platform: NodeJS.Platform): Promise<void> {
    const status = this.#status.get(command.tool);

    if (!status) return;
    const { secrets } = installEnv(env);

    try {
      await installAgentTool({
        command,
        npm,
        spec: agentToolSpec(command.tool),
        dataDir: this.#options.dataDir,
        env,
        platform,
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
    this.#cache.invalidate(command.tool);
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

        // A browser that held login values must be confirmed closed before its masking state goes.
        if (sessionMarked(session)) await closeBrowserSession(this.#probeOptions(), session);
        forgetSessionLogins(session);
        await this.#devices.release(threadId);
      }
    });
  }

  async threadOpened(threadId: string): Promise<void> {
    await this.#lifecycle.open(threadId);

    if (!this.#lifecycle.isClosed(threadId)) this.#devices.open(threadId);
  }

  async run(command: RunAgentTool): Promise<Awaited<ReturnType<typeof runAgentToolOperation>>> {
    return this.#lifecycle.run(command.session, () => this.#run(command));
  }

  async #run(command: RunAgentTool): Promise<Awaited<ReturnType<typeof runAgentToolOperation>>> {
    const spec = agentToolSpec(command.tool);
    agentToolOperationArgs(command, "screenshot.png");

    if (this.#installing.has(command.tool))
      throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", `${spec.label} is being installed`);
    const found = await this.#cache.discover(spec, this.#probeOptions(), command);

    if (!found.installed) throw new AgentToolRefused("AGENT_TOOL_NOT_INSTALLED", `${spec.label} is not installed`);

    if (!found.ready) throw new AgentToolRefused("AGENT_TOOL_NOT_READY", found.detail);
    this.#lifecycle.assertOpen(command.session);

    try {
      if (command.tool === AgentTool.DESKTOP)
        await this.#desktopCursors.prepareCli(
          agentToolSession(command.session),
          found.path,
          toolEnvironment(this.#probeOptions().env ?? process.env),
          AbortSignal.timeout(5_000),
        );

      const run = () =>
        runAgentToolOperation(command, found.path, this.#probeOptions().env ?? process.env, () =>
          this.#lifecycle.assertOpen(command.session),
        );

      return command.tool === AgentTool.DEVICE
        ? await this.#devices.use(command, AbortSignal.timeout(60_000), run)
        : await run();
    } catch (error) {
      this.#cache.invalidate(command.tool);
      throw error;
    }
  }

  /** Startup cleanup: managed devices, and browsers a crashed worker left holding login values. */
  async recover(): Promise<void> {
    const results = await Promise.allSettled([
      this.#devices.recover(),
      closeLoginBrowsers((session) => closeBrowserSession(this.#probeOptions(), session), true),
    ]);

    const failed = results.find((result) => result.status === "rejected");

    if (failed) throw failed.reason;
  }

  async close(): Promise<void> {
    this.#desktopCursors.close();

    try {
      await closeLoginBrowsers((session) => closeBrowserSession(this.#probeOptions(), session), false);
    } finally {
      await this.#devices.close();
    }
  }

  /** Preview backends resolve once, then retain this pinned runtime until their lease ends. */
  async resolvePreviewScope(scope: RunAgentTool, defaults?: AgentToolSessionDefaults) {
    return this.#lifecycle.run(scope.session, () => this.#resolvePreviewScope(scope, defaults));
  }

  async #resolvePreviewScope(scope: RunAgentTool, defaults?: AgentToolSessionDefaults) {
    const desktopDefaultApp =
      scope.tool === AgentTool.DESKTOP && !scope.app && !scope.windowId ? defaults?.desktop?.app : undefined;

    validateAgentToolCommand(desktopDefaultApp ? { ...scope, app: desktopDefaultApp } : scope);
    const spec = agentToolSpec(scope.tool);

    if (this.#installing.has(scope.tool))
      throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", `${spec.label} is being installed`);
    // Discovery uses the active device session; explicit catalog selectors are resolved by the preview backend.
    const found = await this.#cache.discover(spec, this.#probeOptions(), { session: scope.session });

    // Device discovery can require a selector; its catalog must remain reachable before a target is chosen.
    const supported = agentToolPlatformSupported(
      this.#options.probe?.platform ?? process.platform,
      this.#options.probe?.arch ?? process.arch,
    );

    if (
      !found.ready &&
      !(scope.tool === AgentTool.DEVICE && found.installed && found.version === spec.version && supported)
    )
      throw new AgentToolRefused("AGENT_TOOL_NOT_READY", found.detail);
    this.#lifecycle.assertOpen(scope.session);
    const source = this.#probeOptions().env ?? process.env;
    const { secrets } = installEnv(source);

    const env = toolEnvironment(source);
    const session = agentToolSession(scope.session);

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
      ...(scope.tool === AgentTool.BROWSER && {
        initializeBrowser: browserDefaultsInitializer(found.path, env, session, defaults?.browser),
      }),
      executable: found.path,
      env,
      scope,
      redact: (detail: string) => redactLine(detail, secrets),
    };
  }
}

export { AgentTool, type AgentToolProgress, type RunAgentTool };
