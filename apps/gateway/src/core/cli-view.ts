import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { CliInstallMethod, Provider, ui, type CliTool } from "@canopy/contracts";
import { isAcpUpdate, parsePiAcpVersion, validAcpVersion } from "@canopy/domain/acp-agent-versions";
import { compareVersions } from "@canopy/updater";
import { keyOf, type CliKey } from "./cli-latest.ts";
import { runningTurns, type WorkerRow } from "./cli-report-rows.ts";
import type { CliUpdateChecks } from "./cli-update-checks.ts";

export const LABELS: Record<CliKey, string> = {
  claude: "Claude Code",
  codex: "Codex",
  grok: "Grok",
  antigravity: "Antigravity",
};

export const newer = (latest: string, current: string): boolean => {
  try {
    return compareVersions(latest, current) > 0;
  } catch {
    // Versions that cannot be compared provide no evidence of an upgrade.
    return false;
  }
};

export const MANAGED: Partial<Record<CliInstallMethod, string>> = {
  [CliInstallMethod.HOMEBREW]: "Homebrew",
  [CliInstallMethod.MISE]: "mise",
  [CliInstallMethod.ASDF]: "asdf",
  [CliInstallMethod.YARN]: "Yarn",
  [CliInstallMethod.DOCKER]: "the image",
};

export const managedBy = (tool: CliTool): string =>
  tool.method === CliInstallMethod.MISE && tool.installable ? "" : (MANAGED[tool.method] ?? "");

export function validAcpToolVersion(tool: CliTool, version: string): boolean {
  if (!tool.agentId || !validAcpVersion(tool.agentId, version)) return false;

  if (tool.method !== CliInstallMethod.ACP_REGISTRY) return true;

  return tool.agentId === "pi" ? !!parsePiAcpVersion(version) : /^\d+\.\d+\.\d+$/.test(version);
}

export function canInstallCli(tool: CliTool) {
  if (!tool.installable || managedBy(tool) || tool.method === CliInstallMethod.OTHER) return false;

  if (tool.provider === Provider.ACP) return !!tool.updateSource && validAcpToolVersion(tool, tool.version);

  return !!keyOf(tool.provider);
}

/** Old workers used the literal package prefix for resource arbitration. A digest preserves group equality. */
export function publicCliResource(resource: string) {
  const match = /^(prefix|file|uv):(.+)$/.exec(resource);

  if (!match?.[2] || /^[a-f0-9]{64}$/.test(match[2])) return resource;

  return `${match[1]}:${createHash("sha256").update(match[2]).digest("hex")}`;
}

/** A cached running report may include a launcher that was still being verified. */
export function cachedCli(tool: CliTool): CliTool {
  const { install, ...cached } = tool;

  return install?.state === "running" ? { ...cached, version: install.previousVersion } : tool;
}

export function newerTool(tool: CliTool, latest: string) {
  return tool.provider === Provider.ACP
    ? validAcpToolVersion(tool, latest) && isAcpUpdate(tool.agentId, tool.version, latest)
    : newer(latest, tool.version);
}

export function cliLatest(checks: CliUpdateChecks, workerId: string, tool: CliTool) {
  if (tool.provider === Provider.ACP) {
    if (!tool.latestVersion && !tool.latestError && !tool.latestCheckedAt) return undefined;

    return create(ui.CliLatestSchema, {
      provider: tool.provider,
      toolId: tool.toolId,
      version: tool.latestVersion,
      error: tool.latestError,
      checkedAt: tool.latestCheckedAt,
    });
  }

  const latest = checks.get(workerId, tool.provider);

  return (
    latest &&
    create(ui.CliLatestSchema, {
      provider: tool.provider,
      version: latest.version,
      error: latest.error,
      checkedAt: timestampFromDate(new Date(latest.checkedAt)),
    })
  );
}

export function cliView(
  worker: ui.Worker,
  row: WorkerRow,
  tool: CliTool,
  capable: boolean,
  upgradeOnlySupported: boolean,
  latest: ui.CliLatest | undefined,
  log: string[] | undefined,
): ui.WorkerCliTool {
  const running = runningTurns(row, tool);
  const updateAvailable = Boolean(latest?.version && tool.version && newerTool(tool, latest.version));
  const installed = tool.method !== CliInstallMethod.NOT_INSTALLED;

  const action =
    !canInstallCli(tool) || (tool.provider === Provider.ACP && latest?.error)
      ? ""
      : !installed
        ? "install"
        : updateAvailable
          ? "update"
          : "";

  const installing = tool.install?.state === "running";

  const blocked = !action
    ? ""
    : !row.owned
      ? "Only the worker's owner can install CLIs"
      : !worker.online
        ? "The worker is offline"
        : !capable
          ? "Update this worker to install CLIs from Canopy"
          : installing
            ? "Installing…"
            : running > 0
              ? `Waiting for ${running} running turn${running === 1 ? "" : "s"} to finish`
              : "";

  const installResource = publicCliResource(tool.installResource);

  return create(ui.WorkerCliToolSchema, {
    tool: installResource === tool.installResource ? tool : { ...tool, installResource },
    latest,
    updateAvailable,
    action,
    upgradeOnlySupported: capable && upgradeOnlySupported,
    blockedReason: blocked,
    managedBy: managedBy(tool),
    runningTurns: running,
    log: tool.install ? (log ?? []) : [],
  });
}
