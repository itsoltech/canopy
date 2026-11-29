import { create, type DescMethod, type Message } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { ACP_CLI_UPDATES_CAPABILITY } from "@canopy/domain/release/protocol";
import { REMOTE_CLI_UPGRADE_ONLY } from "@canopy/domain/computers";
import { computersState, type Connection } from "./runtime-context.ts";
import { publicCliResource } from "../core/cli-view.ts";
import { configAllowed } from "./runtime-config.ts";
import { linkedMessage } from "./remote-policy.ts";
import type { LinkedComputers } from "./runtime.ts";

export function keyedCliInstall(method: DescMethod, request: Message) {
  if (method.name !== "InstallCli") return false;
  const r = linkedMessage(ui.InstallCliRequestSchema, request);

  return r.provider === Provider.ACP || r.provider === Provider.ANTIGRAVITY || !!r.toolId || !!r.expectedSource;
}

export function supportsGuardedCli(computers: LinkedComputers, connection: Connection) {
  return (
    computers.hello().capabilities.includes(REMOTE_CLI_UPGRADE_ONLY) &&
    connection.capabilities?.has(REMOTE_CLI_UPGRADE_ONLY) === true
  );
}

export function supportsCliInstall(computers: LinkedComputers, connection: Connection, guarded: boolean) {
  return (
    computers.hello().capabilities.includes(ACP_CLI_UPDATES_CAPABILITY) &&
    connection.capabilities?.has(ACP_CLI_UPDATES_CAPABILITY) === true &&
    (!guarded || supportsGuardedCli(computers, connection))
  );
}

export interface LinkedCliAccess {
  keyed: boolean;
  upgradeOnly: boolean;
}

export function linkedCliAccess(computers: LinkedComputers | undefined, peer: string): LinkedCliAccess {
  if (!computers) return { keyed: false, upgradeOnly: false };
  const connections = [...(computers[computersState].active.get(peer) ?? [])];

  return {
    keyed: connections.some((c) => supportsCliInstall(computers, c, true) && configAllowed(computers, peer, c)),
    upgradeOnly: connections.some(
      (c) => c.ready && c.protocol && c.remote && !c.remote.closed && supportsGuardedCli(computers, c),
    ),
  };
}

/** Errors, alternate paths, manual commands, and installer output may include the owner's private launcher. */
export function linkedCliTool(item: ui.WorkerCliTool, access: LinkedCliAccess): ui.WorkerCliTool {
  const tool = item.tool;

  if (!tool) return item;
  const installResource = publicCliResource(tool.installResource);
  const allowed = access.keyed;

  const upgradeOnlySupported =
    item.upgradeOnlySupported &&
    access.upgradeOnly &&
    ((tool.provider !== Provider.ANTIGRAVITY && tool.provider !== Provider.ACP) || allowed);

  if (tool.provider !== Provider.ACP) {
    if (tool.provider === Provider.ANTIGRAVITY && item.action && !allowed)
      return {
        ...item,
        upgradeOnlySupported,
        tool: { ...tool, installResource },
        action: "",
        blockedReason: "Manage this CLI on its home computer.",
      };

    return { ...item, upgradeOnlySupported, tool: { ...tool, installResource } };
  }

  const install = tool.install;

  return create(ui.WorkerCliToolSchema, {
    tool: {
      provider: tool.provider,
      toolId: tool.toolId,
      agentId: tool.agentId,
      label: tool.label,
      version: tool.version,
      latestVersion: tool.latestVersion,
      latestError: tool.latestError ? "The worker could not check this release." : "",
      latestCheckedAt: tool.latestCheckedAt,
      method: tool.method,
      installable: tool.installable,
      installResource: allowed ? installResource : "",
      updateSource: allowed ? tool.updateSource : "",
      install: install && {
        installId: install.installId,
        state: install.state,
        error: install.error ? "See the install error on the worker’s home computer." : "",
        targetVersion: install.targetVersion,
        previousVersion: install.previousVersion,
        startedAt: install.startedAt,
        finishedAt: install.finishedAt,
      },
    },
    latest: item.latest && {
      provider: tool.provider,
      toolId: tool.toolId,
      version: item.latest.version,
      error: item.latest.error ? "The worker could not check this release." : "",
      checkedAt: item.latest.checkedAt,
    },
    action: allowed ? item.action : "",
    blockedReason: !allowed && item.action ? "Manage this CLI on its home computer." : item.blockedReason,
    managedBy: item.managedBy,
    updateAvailable: item.updateAvailable,
    upgradeOnlySupported,
    runningTurns: item.runningTurns,
  });
}
