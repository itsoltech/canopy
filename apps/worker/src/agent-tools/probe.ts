import { existsSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolInfoSchema, type AgentToolInfo } from "@canopy/contracts";
import { ProcessTimeoutError, runProcess } from "@canopy/process-governor";
import { installEnv, redactLine } from "../cli-tools/installer.ts";
import { executablePaths, toolArgv, toolCandidates, toolEnvironment, type ToolEnv, type Which } from "./paths.ts";
import { preflightAgentTool, type ToolReadiness } from "./preflight.ts";
import { serializeAgentTool } from "./queue.ts";
import type { AgentToolScope } from "./scope.ts";
import { AGENT_TOOL_SPECS, agentToolSpec, type AgentToolSpec } from "./specs.ts";

export interface AgentToolProbe {
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly env?: ToolEnv;
  readonly dataDir?: string;
  readonly which?: Which;
  readonly version?: (path: string) => Promise<{ line: string } | { error: string }>;
}

const VERSION = /(?<![\w.])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?![\w.+-])/;
export const reportedAgentToolVersion = (line: string): string => line.match(VERSION)?.[1] ?? "";
const firstLine = (text: string) => text.trim().split("\n")[0]?.trim() ?? "";

export async function agentToolVersion(
  spec: AgentToolSpec,
  path: string,
  sourceEnv: ToolEnv,
  signal?: AbortSignal,
  platform: NodeJS.Platform = process.platform,
): Promise<{ line: string } | { error: string }> {
  const env = toolEnvironment(sourceEnv, platform);
  const { secrets } = installEnv(sourceEnv);

  // Allow for cold Windows executables after installation and Device's Node CLI startup.
  const slowStartup =
    spec.tool === AgentTool.DEVICE ||
    ((spec.tool === AgentTool.DESKTOP || spec.tool === AgentTool.BROWSER) && platform === "win32");

  const timeoutMs = slowStartup ? 10_000 : 2_500;

  try {
    const input = {
      argv: toolArgv(path, ["--version"], env, platform),
      env,
      timeoutMs,
      maxBytes: 64 * 1024,
      ...(signal && { signal }),
    };

    const result = await runProcess(input, { kind: "probe", maxQueueMs: timeoutMs, ...(signal && { signal }) });

    return result.code === 0
      ? { line: firstLine(result.stdout) }
      : {
          error: redactLine(
            firstLine(result.stderr) || firstLine(result.stdout) || `exited with code ${result.code}`,
            secrets,
          ),
        };
  } catch (error) {
    return {
      error:
        error instanceof ProcessTimeoutError
          ? "No answer within the version check limit"
          : "The file could not be started",
    };
  }
}

export const agentToolPlatformSupported = (platform: NodeJS.Platform, arch: string): boolean =>
  ["linux", "darwin", "win32"].includes(platform) && ["x64", "arm64"].includes(arch);

export interface DiscoveredAgentTool extends ToolReadiness {
  readonly spec: AgentToolSpec;
  readonly path: string;
  readonly version: string;
  readonly managed: boolean;
  readonly installed: boolean;
  readonly installable: boolean;
}

export function discoverAgentTool(
  spec: AgentToolSpec,
  provided: AgentToolProbe = {},
  scope: AgentToolScope = {},
  mode: "runtime" | "catalog" = "runtime",
): Promise<DiscoveredAgentTool> {
  return serializeAgentTool(`probe:${spec.tool}`, () => discover(spec, provided, scope, mode), 2_500);
}

async function discover(
  spec: AgentToolSpec,
  provided: AgentToolProbe,
  scope: AgentToolScope,
  mode: "runtime" | "catalog",
): Promise<DiscoveredAgentTool> {
  const env = provided.env ?? process.env;
  const platform = provided.platform ?? process.platform;
  const supported = agentToolPlatformSupported(platform, provided.arch ?? process.arch);
  const installable = supported && executablePaths("npm", env, platform, provided.which).length > 0;
  const paths = toolCandidates(spec, env, platform, provided.dataDir, provided.which);

  let best: DiscoveredAgentTool = {
    spec,
    path: "",
    version: "",
    detail: supported ? "Not installed" : "Unsupported operating system or architecture",
    managed: false,
    installed: false,
    ready: false,
    installable,
  };

  // Browser preflight can try both system Chrome and the default runtime (up to two 12s doctor checks
  // plus version discovery). Give it enough outer budget so cold Windows Chrome checks are not cut short.
  const discoveryTimeoutMs = spec.tool === AgentTool.BROWSER ? (platform === "win32" ? 35_000 : 28_000) : 18_000;
  const signal = AbortSignal.timeout(discoveryTimeoutMs);
  const catalog = mode === "catalog" && spec.tool === AgentTool.DEVICE;

  for (const { path, managed } of paths.slice(0, 8)) {
    if (signal.aborted) break;

    if (!existsSync(path)) continue;
    const result = await (provided.version?.(path) ?? agentToolVersion(spec, path, env, signal, platform));
    const version = "line" in result ? reportedAgentToolVersion(result.line) : "";

    const detail = !supported
      ? "Unsupported operating system or architecture"
      : "error" in result
        ? result.error
        : version !== spec.version
          ? `Install the supported version ${spec.version}${version ? ` (found ${version})` : ""}`
          : "";

    const readiness =
      detail || catalog ? { ready: false, detail } : await preflightAgentTool(spec, path, env, platform, scope, signal);

    const found = { spec, path, managed, version, ...readiness, installed: true, installable };

    if (found.ready || (catalog && !detail)) return found;

    if (!best.installed || (version === spec.version && best.version !== spec.version)) best = found;
  }

  return best;
}

export async function discoverAgentTools(provided: AgentToolProbe = {}): Promise<DiscoveredAgentTool[]> {
  return Promise.all(
    AGENT_TOOL_SPECS.map(({ tool }) => discoverAgentTool(agentToolSpec(tool, provided.dataDir), provided)),
  );
}

export function agentToolInfo(found: DiscoveredAgentTool, status?: AgentToolInfo["install"]): AgentToolInfo {
  return create(AgentToolInfoSchema, {
    tool: found.spec.tool,
    packageName: found.spec.packageName,
    path: found.path,
    version: found.version,
    managed: found.managed,
    activeVersion: found.spec.version,
    installed: found.installed,
    ready: found.ready && status?.state !== "running",
    installable: found.installable,
    detail: found.detail,
    screenshot: found.spec.screenshot,
    stream: found.spec.stream,
    ...(status && { install: status }),
  });
}
