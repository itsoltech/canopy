import { AgentTool, type AgentToolInfo, type ui } from "@canopy/contracts";
import { gt, valid } from "semver";

export type AgentToolPackage = "agent-browser" | "agent-desktop" | "agent-device";

export const agentToolPackages = new Map<AgentTool, AgentToolPackage>([
  [AgentTool.BROWSER, "agent-browser"],
  [AgentTool.DESKTOP, "agent-desktop"],
  [AgentTool.DEVICE, "agent-device"],
]);

// Older workers only accept the version bundled in their tool specification.
const defaults = new Map([
  [AgentTool.BROWSER, "0.43.0"],
  [AgentTool.DESKTOP, "1.3.1"],
  [AgentTool.DEVICE, "0.21.37"],
]);

export const activeAgentToolVersion = (tool: AgentToolInfo) => tool.activeVersion || defaults.get(tool.tool);

export const agentToolVersionMatches = (tool: AgentToolInfo) =>
  tool.installed && !!tool.version && tool.version === activeAgentToolVersion(tool);

export const stableAgentToolVersion = (version: string) =>
  version.length <= 64 && /^\d+\.\d+\.\d+$/.test(version) && valid(version) === version;

export const isAgentToolUpgrade = (current: string, target: string) =>
  stableAgentToolVersion(current) && stableAgentToolVersion(target) && gt(target, current);

export function managedAgentTool(tool: AgentToolInfo) {
  return tool.managed && tool.activeVersion && agentToolVersionMatches(tool)
    ? agentToolPackages.get(tool.tool)
    : undefined;
}

export function agentToolUpdate(tool: AgentToolInfo, latest?: ui.CliLatest) {
  return latest && !latest.error && managedAgentTool(tool) && isAgentToolUpgrade(tool.version, latest.version)
    ? latest.version
    : "";
}

export function agentToolInstallRequest(workerId: string, tool: AgentTool, version = "") {
  return { workerId, tool, version, installRuntime: tool === AgentTool.BROWSER };
}

/** Agent Device can list targets before a device passes its readiness check. */
export function isPreviewReady(tool: AgentToolInfo | undefined): boolean {
  return tool?.tool === AgentTool.DEVICE
    ? agentToolVersionMatches(tool) && tool.install?.state !== "running"
    : Boolean(tool?.ready);
}
