import { mkdirSync } from "node:fs";
import { release } from "node:os";
import { isAbsolute } from "node:path";
import { AgentTool, type InstallAgentTool } from "@canopy/contracts";
import { isAgentToolUpgrade } from "@canopy/domain/release/agent-tools";
import { processGovernor, runProcess } from "@canopy/process-governor";
import { installEnv, redactLine } from "../cli-tools/installer.ts";
import {
  executablePaths,
  managedPrefix,
  managedToolPath,
  resolveLauncher,
  toolArgv,
  toolEnvironment,
  type ToolEnv,
  type Which,
} from "./paths.ts";
import { agentToolPlatformSupported, agentToolVersion, discoverAgentTool, reportedAgentToolVersion } from "./probe.ts";
import { preflightAgentTool, type ToolReadiness } from "./preflight.ts";
import { serializeAgentTool } from "./queue.ts";
import { agentToolSpec, selectAgentToolVersion, type AgentToolSpec } from "./specs.ts";
import { agentProbeOptions, AgentToolRefused, type AgentToolsOptions, type ReportInit } from "./reports.ts";

const INSTALL_TIMEOUT = 10 * 60_000;

export interface AgentToolInstallInput {
  readonly command: InstallAgentTool;
  readonly spec: AgentToolSpec;
  readonly npm: string;
  readonly which?: Which;
  readonly dataDir: string;
  readonly env: ToolEnv;
  readonly platform: NodeJS.Platform;
  emit(line: string): Promise<void>;
}

function validateTarget(active: AgentToolSpec, version: string, upgradeOnly: boolean): void {
  if (upgradeOnly) {
    if (!isAgentToolUpgrade(active.version, version))
      throw new AgentToolRefused("INVALID_VERSION", `Choose a stable version newer than ${active.version}`);
  } else if (version !== active.version) {
    // Older gateways do not validate npm update targets. Keep their installs pinned.
    throw new AgentToolRefused("INVALID_VERSION", `${active.label} is pinned to ${active.version}`);
  }
}

export function prepareAgentToolInstall(command: InstallAgentTool, options: AgentToolsOptions, report?: ReportInit) {
  const { dataDir } = options;
  const active = agentToolSpec(command.tool, dataDir);
  const probe = agentProbeOptions(options);
  const env = probe.env ?? process.env;
  const platform = probe.platform ?? process.platform;
  const version = command.version || active.version;

  if (!command.installId) throw new AgentToolRefused("INVALID_COMMAND", "install_id missing");

  if (!agentToolPlatformSupported(platform, probe.arch ?? process.arch))
    throw new AgentToolRefused(
      "UNSUPPORTED_PLATFORM",
      "Automation tools are not supported on this operating system or architecture",
    );

  validateTarget(active, version, command.upgradeOnly);

  if (command.upgradeOnly) {
    const last = report?.tools?.find((item) => item.tool === command.tool);
    const path = managedToolPath(dataDir, active, platform);

    if (!path || (last && (!last.managed || last.path !== path || last.version !== active.version)))
      throw new AgentToolRefused(
        "AGENT_TOOL_NOT_MANAGED",
        `Canopy can only update its own installation of ${active.label}`,
      );
  }

  const npmPath = executablePaths("npm", env, platform, probe.which)[0];
  const npm = npmPath ? resolveLauncher(npmPath, "npm") : "";

  if (!npm) throw new AgentToolRefused("NPM_NOT_FOUND", "npm is required to install automation tools");

  return {
    command,
    spec: { ...active, version },
    dataDir,
    npm,
    env,
    platform,
    ...(probe.which && { which: probe.which }),
  };
}

/** One npm recipe at a time, including its postinstall and runtime verification. */
export function installAgentTool(input: AgentToolInstallInput): Promise<void> {
  return serializeAgentTool("npm", () => serializeAgentTool("operations", () => install(input)));
}

async function install(input: AgentToolInstallInput): Promise<void> {
  const { spec, command, dataDir, platform } = input;
  const { secrets } = installEnv(input.env);
  const env = toolEnvironment(input.env, platform);
  const prefix = managedPrefix(dataDir, spec);

  const run = async (path: string, args: readonly string[]) => {
    const result = await runProcess(
      {
        argv: toolArgv(path, args, env, platform),
        cwd: prefix,
        env,
        timeoutMs: INSTALL_TIMEOUT,
        maxBytes: 2 * 1024 * 1024,
      },
      { kind: "install", maxQueueMs: INSTALL_TIMEOUT },
    );

    for (const line of `${result.stdout}\n${result.stderr}`.split("\n")) {
      const text = redactLine(line, secrets);

      if (text) await input.emit(text);
    }

    if (result.code !== 0) throw new Error(`Installer exited with code ${result.code}`);
  };

  try {
    // Recheck the selection after waiting for any other installer using this data directory.
    const active = agentToolSpec(command.tool, dataDir);
    validateTarget(active, spec.version, command.upgradeOnly);

    if (command.upgradeOnly) await verifyManagedTool(input, active);
    else if (platform === "darwin" && spec.tool === AgentTool.DESKTOP) {
      const existing = await discoverAgentTool(spec, { dataDir, env: input.env, platform });

      if (existing.ready || existing.macPermissionPane) {
        await finishInstall(input, env, existing);

        return;
      }
    }

    mkdirSync(prefix, { recursive: true, mode: 0o700 });
    await run(input.npm, [
      "install",
      "--global",
      "--prefix",
      prefix,
      "--no-fund",
      "--no-audit",
      "--include=optional",
      `--allow-scripts=${spec.packageName}`,
      `${spec.packageName}@${spec.version}`,
    ]);
    const path = await verifyManagedTool(input, spec);

    if (command.installRuntime && spec.tool === AgentTool.BROWSER) await run(path, ["install"]);
    const readiness = await preflightAgentTool(spec, path, input.env, platform);

    await finishInstall(input, env, readiness);

    if (command.upgradeOnly) selectAgentToolVersion(dataDir, spec);
  } finally {
    processGovernor.invalidate();
  }
}

async function verifyManagedTool(input: AgentToolInstallInput, spec: AgentToolSpec): Promise<string> {
  const path = managedToolPath(input.dataDir, spec, input.platform);

  if (!path) throw new Error(`${spec.label} was not found in its managed prefix`);
  const version = await agentToolVersion(spec, path, input.env, undefined, input.platform);

  if ("error" in version) throw new Error(`Could not check ${spec.label} version: ${version.error}`);
  const reported = reportedAgentToolVersion(version.line);

  if (reported !== spec.version)
    throw new Error(
      `${spec.label} did not report the expected version ${spec.version}${reported ? ` (found ${reported})` : ""}`,
    );

  return path;
}

async function finishInstall(input: AgentToolInstallInput, env: ToolEnv, readiness: ToolReadiness) {
  const { spec } = input;

  if (readiness.ready) {
    await input.emit(`${spec.label} ${spec.version} is ready`);
  } else if (input.command.upgradeOnly && readiness.needsDevice) {
    await input.emit(`${spec.label} ${spec.version} is installed. ${readiness.detail}`);
  } else if (readiness.macPermissionPane) {
    await input.emit(`${spec.label} ${spec.version} is installed.`);
    await input.emit(readiness.detail);
    await openPermissionSettings(input, readiness.macPermissionPane, env);
  } else {
    throw new Error(`Installed ${spec.label} ${spec.version}, but it is not ready: ${readiness.detail}`);
  }
}

// The CLI guide can become the key window during authentication. Ask Finder
// to reveal the bundle before opening Settings, never in response to a probe.
async function openPermissionSettings(
  input: AgentToolInstallInput,
  pane: NonNullable<ToolReadiness["macPermissionPane"]>,
  env: ToolEnv,
): Promise<void> {
  const opener = input.which?.("open") ?? "/usr/bin/open";
  const bundle = input.env["CANOPY_DESKTOP_APP_PATH"];

  if (bundle) {
    const revealed =
      isAbsolute(bundle) && bundle.endsWith(".app") && (await openOnMac([opener, "-g", "-R", bundle], env));

    if (!revealed) await input.emit("Finder couldn’t select Canopy. Use the + button in System Settings to add it.");
  }

  // Ventura (Darwin 22) introduced the Privacy & Security extension.
  const settings =
    Number.parseInt(release(), 10) < 22
      ? "com.apple.preference.security"
      : "com.apple.settings.PrivacySecurity.extension";

  const opened = await openOnMac([opener, `x-apple.systempreferences:${settings}?${pane}`], env);

  if (!opened)
    await input.emit(
      "Canopy couldn’t open System Settings. Open System Settings → Privacy & Security on the Mac running this worker.",
    );
}

async function openOnMac(argv: string[], env: ToolEnv): Promise<boolean> {
  try {
    const result = await runProcess(
      {
        argv,
        env,
        timeoutMs: 12_000,
        maxBytes: 64 * 1024,
      },
      { kind: "install", maxQueueMs: 2_500 },
    );

    return result.code === 0;
  } catch {
    // The worker may have no graphical session.
    return false;
  }
}
