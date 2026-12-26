import { AgentTool, type PermissionMode, Provider, type ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import type { ConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
import { instanceKeyOf } from "#lib/features/providers/instances.ts";
import { cliLabel } from "#lib/features/workers/cli-tools.svelte.ts";
import { permissionLabel } from "#lib/features/threads/labels.ts";
import { matchesTaskConnector, type TaskConnector } from "./task-access.ts";
import { setupAgentModels, setupAgentRows } from "./setup-agent.ts";

export interface TaskStep {
  text: string;
  action?: { label: string; href: string } | { label: string; run: () => void };
}

export type TaskTool = AgentTool.BROWSER | AgentTool.DESKTOP;

export function taskModels(worker: ui.Worker, catalog: ui.WorkerModels | undefined, mode: PermissionMode) {
  return setupAgentModels(worker, catalog).filter((model) => supportsThreadPermission(Provider[model.provider], mode));
}

export function workerSettings(worker: ui.Worker, text: string, anchor = ""): TaskStep {
  return {
    text,
    action: { label: "Open worker settings", href: `/settings/workers/${encodeURIComponent(worker.id)}${anchor}` },
  };
}

/** Only suggest sign-in or installation when this worker has reported the problem. */
export function agentStep(worker: ui.Worker, catalog: ui.WorkerModels | undefined, mode: PermissionMode): TaskStep {
  const rows = setupAgentRows(worker, catalog);

  const providers = {
    label: "Open provider settings",
    href: `/settings/providers?worker=${encodeURIComponent(worker.id)}`,
  };

  if (rows.some((row) => row.status === "ready"))
    return { text: `Choose an agent that supports ${permissionLabel(mode)} for this task.`, action: providers };

  if (rows.some((row) => row.status === "syncing" || row.status === "checking_models"))
    return { text: `Checking models on “${worker.name}”…`, action: providers };

  if (rows.some((row) => row.status === "installing"))
    return workerSettings(worker, `Installing an agent CLI on “${worker.name}”…`, "#agent-clis");

  const login = rows.find((row) => row.status === "signed_out" || row.status === "expired");

  if (login?.instance) {
    const name = cliLabel(Provider[login.provider]);

    return {
      text:
        login.status === "expired"
          ? `Sign in to ${name} again on “${worker.name}”.`
          : `Sign in to ${name} on “${worker.name}”.`,
      action: { ...providers, href: `${providers.href}&instance=${encodeURIComponent(instanceKeyOf(login.instance))}` },
    };
  }

  if (rows.some((row) => row.status === "missing_cli"))
    return workerSettings(worker, `Install an agent CLI on “${worker.name}”.`, "#agent-clis");

  return { text: `“${worker.name}” has no available model.`, action: providers };
}

export function toolStep(worker: ui.Worker, tool: TaskTool): TaskStep {
  const entry = worker.agentTools.find((item) => item.tool?.tool === tool);
  const name = tool === AgentTool.BROWSER ? "Agent Browser" : "Agent Desktop";

  if (entry?.blockedReason && entry.tool?.install?.state !== "running")
    return workerSettings(worker, `Update “${worker.name}” to set up ${name}.`);

  const text =
    entry?.tool?.install?.state === "running"
      ? `Installing ${name} on “${worker.name}”…`
      : entry?.tool?.ready && !entry.enabled
        ? `Allow agents on “${worker.name}” to use ${name}.`
        : `Set up ${name} on “${worker.name}”.`;

  return { text, action: { label: "Open agent tools", href: "/settings/agent-tools#topic-access" } };
}

export const connectorName = (type: TaskConnector) => (type === "slack" ? "Slack User" : "email");

const accessTarget = (project: ui.Project) => (project.kind === "scratch" ? "No project" : `“${project.name}”`);

export function connectorStep(
  connector: TaskConnector,
  access: ConnectorAccounts,
  project: ui.Project,
  taskId: string | undefined,
  granted: readonly ui.Project[],
): TaskStep | undefined {
  if (access.loading) return { text: "Checking connector access…" };

  if (access.error) return { text: access.error, action: { label: "Retry", run: () => void access.reload() } };

  if (granted.includes(project)) return;

  const accounts = access.accounts.filter((account) => matchesTaskConnector(connector, account.connectorType));
  const name = connectorName(connector);
  const target = accessTarget(project);

  if (accounts.length && accounts.every((account) => account.allProjects === undefined))
    return { text: "Update Canopy on your gateway to manage project access." };

  if (project.kind === "scratch" && accounts.length && accounts.every((account) => account.noProject === undefined))
    return { text: `Choose a project or update Canopy on your gateway to use ${name} in No project.` };

  const query = new URLSearchParams();

  if (taskId) query.set("fromTask", taskId);

  if (project.kind !== "scratch") query.set("project", project.id);
  const action = { label: "Open connectors", href: query.size ? `/connectors?${query}` : "/connectors" };

  if (accounts.some((account) => account.status === "connected"))
    return {
      text: granted[0]
        ? `Switch to ${accessTarget(granted[0])} or allow ${name} access for ${target}.`
        : `Allow ${name} access for ${target}.`,
      action,
    };

  if (accounts.some((account) => account.status === "needs_reconnect" || account.status === "disconnected"))
    return { text: `Reconnect your ${name} account.`, action };

  if (accounts.some((account) => account.status === "error"))
    return { text: `${name} tools are unavailable. Test the connection.`, action };

  if (connector === "slack" && access.types.some((type) => type.id === connector)) {
    query.set("add", connector);

    return {
      text: `Allow Slack User access for ${target}. You can review permissions before connecting.`,
      action: { label: "Connect Slack User", href: `/connectors?${query}` },
    };
  }

  if (connector === "mail" && access.types.some((type) => matchesTaskConnector(connector, type.id)))
    return { text: `Connect Google Workspace or Microsoft 365 and allow access for ${target}.`, action };

  return {
    text: connector === "mail" ? "Email is unavailable on this gateway." : "Slack User is unavailable on this gateway.",
    action,
  };
}
