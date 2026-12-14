import { create } from "@bufbuild/protobuf";
import { agentTools } from "../agent-tool-settings.ts";
import { agentToolInstallRequest, agentToolUpdate, managedAgentTool } from "./agent-tools.ts";
import { CliInstallMethod, Provider, type CliTool, ui } from "@canopy/contracts";
import { acpAgentBrand } from "../acp-agents.ts";
import { parsePiAcpVersion, reachedAcpVersion } from "../acp-agent-versions.ts";
import { harnessName } from "../harnesses.ts";
import { ACP_CLI_UPDATES_CAPABILITY } from "./protocol.ts";
import { cliManagedExternally } from "./update-actions.ts";

export const cliLabel = (provider: Provider, label = ""): string =>
  label || (provider === Provider.CLAUDE ? "Claude Code" : harnessName(provider));

export const cliProduct = (tool: CliTool): string => {
  const name = tool.provider === Provider.ACP ? acpAgentBrand(tool.agentId)?.name : "";

  return name && name !== tool.label ? name : "";
};

const methods = new Map([
  [CliInstallMethod.NATIVE, "Native installer"],
  [CliInstallMethod.NPM, "npm global"],
  [CliInstallMethod.BUN, "Bun global"],
  [CliInstallMethod.VOLTA, "Volta"],
  [CliInstallMethod.PNPM, "pnpm global"],
  [CliInstallMethod.YARN, "Yarn global"],
  [CliInstallMethod.HOMEBREW, "Homebrew"],
  [CliInstallMethod.MISE, "mise"],
  [CliInstallMethod.ASDF, "asdf"],
  [CliInstallMethod.DOCKER, "Container image"],
  [CliInstallMethod.OTHER, "Other install"],
  [CliInstallMethod.NOT_INSTALLED, "Not installed"],
  [CliInstallMethod.UV, "uv"],
  [CliInstallMethod.AGENT_TOOL, "Installed by Canopy"],
  [CliInstallMethod.ACP_REGISTRY, "Installed by Canopy"],
]);

export const methodLabel = (method: CliInstallMethod): string => methods.get(method) ?? "Unknown install method";

export function cliVersion(agentId: string, version: string, releaseName = ""): string {
  const pi = agentId === "pi" && parsePiAcpVersion(version);

  return pi
    ? `${releaseName || "Pi"} ${pi.engine} · adapter ${pi.adapter}`
    : [releaseName, version].filter(Boolean).join(" ");
}

export const cliInstalled = (tool: CliTool): boolean =>
  tool.method !== CliInstallMethod.NOT_INSTALLED && tool.method !== CliInstallMethod.UNSPECIFIED;

export const installedCliVersion = (tool: CliTool): string =>
  tool.method === CliInstallMethod.NOT_INSTALLED
    ? "Not installed"
    : cliVersion(tool.agentId, tool.version) || "Version unknown";

export function cliIsCurrent(item: ui.WorkerCliTool): boolean {
  const tool = item.tool;

  if (!tool?.version || !cliInstalled(tool) || !item.latest?.version || item.latest.error || item.updateAvailable)
    return false;

  return tool.provider !== Provider.ACP || reachedAcpVersion(tool.agentId, tool.version, item.latest.version);
}

export const cliRowKey = (workerId: string, tool: CliTool): string =>
  JSON.stringify([workerId, tool.provider, tool.toolId, tool.updateSource]);

export const cliSupportsBulkUpdate = (item: ui.WorkerCliTool): boolean =>
  item.tool?.provider === Provider.ACP || item.upgradeOnlySupported;

export function cliInstallRequest(worker: ui.Worker, item: ui.WorkerCliTool, bulk = false) {
  const tool = item.tool;

  if (
    !tool ||
    !worker.online ||
    !["update", "install"].includes(item.action) ||
    (bulk && (item.action !== "update" || !item.latest?.version || !cliSupportsBulkUpdate(item))) ||
    item.blockedReason ||
    tool.install?.state === "running" ||
    cliManagedExternally(item)
  )
    return undefined;

  if (
    tool.provider === Provider.ACP &&
    ((!worker.nodeId && !worker.owned) ||
      !tool.toolId ||
      !tool.updateSource ||
      !item.latest?.version ||
      item.latest.error)
  )
    return undefined;

  if (tool.method === CliInstallMethod.AGENT_TOOL) {
    const target = worker.agentTools.find(({ tool: info }) => info && managedAgentTool(info) === tool.toolId);
    const version = target?.tool && agentToolUpdate(target.tool, target.latest);

    if (!target?.enabled || !target.tool || target.action !== "update" || !version || version !== item.latest?.version)
      return undefined;

    return agentToolInstallRequest(worker.id, target.tool.tool, version);
  }

  return {
    workerId: worker.id,
    provider: tool.provider,
    version: item.latest?.version || "",
    ...(tool.toolId && {
      toolId: tool.toolId,
      expectedSource: tool.updateSource,
    }),
    upgradeOnly: item.action === "update" && (tool.provider === Provider.ACP || bulk),
  };
}

/** The same inventory drives per-worker details, update badges and bulk actions on every client. */
export function cliInventory(worker: ui.Worker): ui.WorkerCliTool[] {
  const automation = worker.agentTools.flatMap(({ enabled, tool, latest, action, blockedReason, log }) => {
    if (!enabled) return [];
    const toolId = tool && managedAgentTool(tool);
    const label = agentTools.find((entry) => entry.tool === tool?.tool)?.name;

    if (!tool || !toolId || !label) return [];
    const updateAvailable = !!agentToolUpdate(tool, latest);
    const install = tool.install;

    return create(ui.WorkerCliToolSchema, {
      tool: {
        toolId,
        label,
        method: CliInstallMethod.AGENT_TOOL,
        version: tool.version,
        path: tool.path,
        installable: tool.installable,
        install: install && {
          installId: install.installId,
          targetVersion: install.targetVersion,
          state: install.state,
          error: install.error,
          startedAt: install.startedAt,
          finishedAt: install.finishedAt,
        },
      },
      latest,
      updateAvailable,
      action: updateAvailable && action === "update" ? "update" : "",
      upgradeOnlySupported: true,
      blockedReason,
      log,
    });
  });

  return [...worker.cliTools, ...automation];
}

/** Offline reports stay in the worker inventory, outside update summaries and their badges. */
export const cliUpdateCount = (worker: ui.Worker): number =>
  worker.online ? cliInventory(worker).filter((item) => item.action === "update").length : 0;

export const hasCliUpdates = (workers: readonly ui.Worker[]): boolean =>
  workers.some((worker) => cliUpdateCount(worker) > 0);

/** Quick actions use the exact reports shown on this gateway, including independent profiles on the same worker. */
export function cliUpdateRows(workers: readonly ui.Worker[]) {
  return workers
    .filter((worker) => worker.online)
    .flatMap((worker) =>
      cliInventory(worker).flatMap((item) => {
        const tool = item.tool;

        if (!tool || (tool.provider === Provider.ACP && !worker.nodeId && !worker.owned)) return [];

        if (
          !item.updateAvailable &&
          item.action !== "update" &&
          !item.latest?.error &&
          !tool.versionError &&
          !["running", "failed"].includes(tool.install?.state ?? "")
        )
          return [];

        const individualOnly =
          !cliSupportsBulkUpdate(item) && item.action === "update" && !!cliInstallRequest(worker, item);

        return [
          {
            worker,
            item,
            tool,
            individualOnly,
            key: cliRowKey(worker.id, tool),
            label: cliLabel(tool.provider, tool.label),
          },
        ];
      }),
    )
    .sort(
      (a, b) =>
        a.label.localeCompare(b.label) || a.worker.name.localeCompare(b.worker.name) || a.key.localeCompare(b.key),
    );
}

export type CliUpdateRow = ReturnType<typeof cliUpdateRows>[number];

interface CliProductGroup {
  key: string;
  name: string;
  rows: CliUpdateRow[];
  targets: CliUpdateRow[];
}

export function cliProductGroups(rows: readonly CliUpdateRow[], blocked?: (worker: ui.Worker) => boolean) {
  const groups = new Map<string, CliProductGroup>();
  const names = new Set<string>();
  const ambiguous = new Set<string>();

  for (const row of rows) {
    const { tool, worker, item } = row;
    const automation = tool.method === CliInstallMethod.AGENT_TOOL;
    const key = JSON.stringify([tool.provider, automation ? tool.toolId : tool.agentId]);
    let group = groups.get(key);

    if (!group) {
      const name = automation
        ? tool.label
        : acpAgentBrand(tool.agentId)?.name || tool.agentId || cliLabel(tool.provider);

      if (names.has(name)) ambiguous.add(name);
      names.add(name);
      group = { key, name, rows: [], targets: [] };
      groups.set(key, group);
    }

    group.rows.push(row);

    if (!blocked?.(worker) && cliInstallRequest(worker, item, true)) group.targets.push(row);
  }

  for (const group of groups.values()) {
    const id = group.rows[0]?.tool.agentId;

    if (id && ambiguous.has(group.name)) group.name += ` (${id})`;
  }

  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface CliCheckTarget {
  id: string;
  name: string;
}

/** A fleet check covers this gateway. A direct peer needs a request for its qualified worker. */
export function cliCheckTargets(
  workers: readonly ui.Worker[],
  computers: Iterable<ui.LinkedComputer>,
): CliCheckTarget[] {
  const peers = new Set(
    Array.from(computers)
      .filter(
        (c) =>
          c.status === "connected" &&
          !c.viaNodeId &&
          c.shareConfig &&
          c.peerShareConfig &&
          c.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY),
      )
      .map((c) => c.nodeId),
  );

  return [
    ...(workers.some((w) => w.online && !w.nodeId) ? [{ id: "", name: "This gateway" }] : []),
    ...workers.flatMap((w) => (w.online && peers.has(w.nodeId) ? [{ id: w.id, name: w.name }] : [])),
  ];
}

export async function checkCliTargets(
  targets: readonly CliCheckTarget[],
  check: (workerId: string) => Promise<{ skipped: string[] }>,
) {
  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        return (await check(target.id)).skipped;
      } catch (cause) {
        return [[target.name, cause instanceof Error ? cause.message : String(cause)].filter(Boolean).join(": ")];
      }
    }),
  );

  return { skipped: results.flat() };
}
