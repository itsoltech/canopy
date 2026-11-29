import { CliInstallMethod } from "@canopy/contracts";
import { ACP_AGENT_PRESETS } from "@canopy/domain/acp-agents";
import { basename, isAbsolute } from "node:path";
import { AcpRegistry } from "../acp-registry/registry.ts";
import type { CliProbe } from "./discovery.ts";
import { nativeNpmTool, presetNpmPackages } from "./acp-native-npm.ts";
import { nativeBinaryTool } from "./acp-native-binary.ts";
import { nativeCursor } from "./acp-native-cursor.ts";
import { nativeVibe } from "./acp-native-vibe.ts";
import { classify } from "./managers.ts";

export type NativeAcpRegistry = Pick<AcpRegistry, "latest"> & Partial<Pick<AcpRegistry, "open" | "host">>;

export interface NativeAcpTool {
  version: string;
  method: CliInstallMethod;
  packageName?: string;
  packageRoot?: string;
  resource?: string;
  manualCommand?: string;
  detail?: string;
  latest?(signal: AbortSignal): Promise<string>;
  update?(version: string, signal: AbortSignal, onLines: (lines: readonly string[]) => void): Promise<void>;
}

const manual = new Map([
  ["cursor", "Update Cursor Agent with its original installer on this computer."],
  ["kiro", "Use Kiro CLI’s updater on this computer."],
  ["goose", "Update Goose with its original package manager on this computer."],
]);

const managedExternally = new Map([
  [CliInstallMethod.HOMEBREW, "Update this executable with Homebrew."],
  [CliInstallMethod.MISE, "Update the selected tool in its mise configuration."],
  [CliInstallMethod.ASDF, "Update the selected tool in its asdf configuration."],
  [CliInstallMethod.VOLTA, "Update the package that provides this command with Volta."],
  [CliInstallMethod.PNPM, "Update the package in the pnpm installation that owns this command."],
  [CliInstallMethod.YARN, "Update the package in the Yarn installation that owns this command."],
]);

/** The caller checks the saved preset arguments. A matching command name alone grants no mutation. */
export async function inspectNativeAcp(
  agentId: string,
  executablePath: string,
  probe: CliProbe,
  piPackageDir?: string,
  registry: NativeAcpRegistry = new AcpRegistry(),
): Promise<NativeAcpTool | undefined> {
  const preset = ACP_AGENT_PRESETS.find((item) => item.id === agentId);
  const executableName = basename(executablePath);

  if (
    !preset ||
    !isAbsolute(executablePath) ||
    (probe.platform === "win32" ? executableName.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "") : executableName) !==
      preset.command
  )
    return;
  const resolved = probe.realpath(executablePath);

  if (!resolved) return;
  const packageTool = await nativeNpmTool(agentId, preset.command, executablePath, probe, registry, piPackageDir);

  const binary =
    !packageTool && (agentId === "oh-my-pi" || agentId === "vercel-fx")
      ? await nativeBinaryTool(agentId, executablePath, resolved, probe, registry)
      : undefined;

  const python =
    !packageTool && agentId === "mistral-vibe" ? await nativeVibe(executablePath, resolved, probe) : undefined;

  const tool =
    packageTool ??
    binary ??
    python ??
    (agentId === "cursor" ? nativeCursor(executablePath, resolved, probe) : undefined);

  if (probe.docker)
    return {
      version: tool?.version ?? "",
      method: CliInstallMethod.DOCKER,
      detail: "Update the agent in the worker image.",
      ...(tool?.packageName && { packageName: tool.packageName }),
      ...(tool?.packageRoot && { packageRoot: tool.packageRoot }),
      ...(tool?.latest && { latest: tool.latest }),
    };

  const candidates = presetNpmPackages.get(agentId) ?? [undefined];

  const owner = candidates
    .map((npm) => classify({ name: preset.command, ...(npm && { npm }) }, executablePath, resolved, probe))
    .find((source) => managedExternally.has(source.method));

  const detail = owner && managedExternally.get(owner.method);

  if (owner && detail) {
    const formula = owner.method === CliInstallMethod.HOMEBREW && owner.owner;

    return {
      version: tool?.version ?? "",
      method: owner.method,
      detail,
      ...(tool?.packageName && { packageName: tool.packageName }),
      ...(tool?.packageRoot && { packageRoot: tool.packageRoot }),
      ...(tool?.latest && { latest: tool.latest }),
      ...(formula &&
        /^(?:--cask )?[a-z\d][a-z\d.+@-]*$/i.test(formula) && { manualCommand: `brew upgrade ${formula}` }),
    };
  }

  if (tool) return tool;

  return {
    version: "",
    method: CliInstallMethod.OTHER,
    detail: manual.get(agentId) ?? "Update this executable with the installer that placed it on this computer.",
  };
}
