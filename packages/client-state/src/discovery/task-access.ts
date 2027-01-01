import type { AgentTool, connectors, ui } from "@canopy/contracts";

export type TaskConnector = "slack" | "mail";

export function matchesTaskConnector(connector: TaskConnector, service: string) {
  return connector === "mail" ? service === "google" || service === "microsoft" : service === connector;
}

/** Match the gateway's turn access for Agent Browser and Agent Desktop on the selected worker. */
export function taskToolReady(worker: ui.Worker, tool: AgentTool.BROWSER | AgentTool.DESKTOP): boolean {
  const entry = worker.agentTools.find((item) => item.tool?.tool === tool);

  return Boolean(
    worker.online &&
    !worker.revokedAt &&
    entry?.enabled &&
    !entry.blockedReason &&
    entry.tool?.installed &&
    entry.tool.ready,
  );
}

/** ListConnectors describes this gateway. All projects excludes No project and bot access is independent. */
export function taskConnectorGranted(account: connectors.ConnectorAccount, project: ui.Project): boolean {
  if (account.status !== "connected" || project.nodeId || project.archivedAt) return false;

  return project.kind === "scratch"
    ? account.noProject === true
    : project.kind === "project" && (account.allProjects === true || account.projectIds.includes(project.id));
}
