import { AgentTool, type ui } from "@canopy/contracts";
import { agentToolVersionMatches, isPreviewReady } from "@canopy/domain/release/agent-tools";

/** Only return fixed states. Tool reports may contain paths, logs and device identifiers. */
export function toolStatus(worker: ui.Worker, tool: AgentTool) {
  if (!worker.online) return "offline";
  const entry = worker.agentTools.find((item) => item.tool?.tool === tool);

  if (!entry?.tool) return "not_reported";
  const info = entry.tool;

  if (info.install?.state === "running") return "installing";

  if (entry.blockedReason) return "worker_update_required";

  if (!entry.enabled) return "disabled";

  if (!info.installed) return "not_installed";

  if (!agentToolVersionMatches(info)) return "version_mismatch";

  if (!isPreviewReady(info)) return "needs_setup";

  return info.ready ? "ready" : "discovery";
}

export function linkBlocker(worker: ui.Worker, computers: readonly ui.LinkedComputer[]) {
  if (!worker.online) return "offline";
  const peer = computers.find((computer) => computer.nodeId === worker.nodeId);

  if (peer?.viaNodeId) return "direct_link_required";

  if (peer?.configUpdateNodeId) return "worker_update_required";

  if (peer && (!peer.shareConfig || !peer.peerShareConfig)) return "share_configuration_required";

  return undefined;
}

export function directDesktopStatus(worker: ui.Worker, computers: readonly ui.LinkedComputer[]) {
  const status = linkBlocker(worker, computers) ?? toolStatus(worker, AgentTool.DESKTOP);
  const grant = worker.agentTools.find((entry) => entry.tool?.tool === AgentTool.DESKTOP)?.desktopGrantRevision;

  return status === "ready" && !grant ? "worker_update_required" : status;
}
