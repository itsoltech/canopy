import { useIsFocused } from "expo-router";
import type { ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { taskConnectorGranted } from "@canopy/client-state/discovery/task-access";
import { useOverview } from "../../state/overview";
import { useOverviewStream } from "../../state/overview-bus";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";
import { useThreadPanel } from "../threads/use-thread-panel";

/** The project in a picker can include workspaces from different computers with the same Git origin. */
export function useAccessScope(worker: ui.Worker | undefined, workspace?: ui.Workspace, thread?: ui.Thread) {
  const { projects } = useOverview();
  const projectId = thread?.projectId || workspace?.homeProjectId || workspace?.projectId || "";
  const project = projects.find((p) => p.id === projectId);
  const workerId = thread?.workerId || workspace?.workerId || "";
  const selected = worker?.id === workerId ? worker : undefined;

  const linked = Boolean(
    thread?.nodeId ||
    project?.nodeId ||
    selected?.nodeId ||
    splitId(thread?.id || workspace?.id || "").node ||
    splitId(workerId).node ||
    splitId(projectId).node ||
    splitId(workspace?.projectId || "").node,
  );

  return { project, linked, worker: selected };
}

export type AccessScope = ReturnType<typeof useAccessScope>;

export function useAccessOnline() {
  const { online } = useSession();
  const { connection } = useOverviewStream();
  const active = useAppActive();
  const focused = useIsFocused();

  return focused && active && online && connection === "live";
}

/** ListConnectors is always local. Its cached result must also stay hidden for remote workspaces. */
export function useProjectAccounts({ project, linked }: AccessScope, enabled: boolean) {
  const { client } = useSession();
  const online = useAccessOnline();
  const read = Boolean(client && enabled && online && !linked && project && !project.archivedAt);
  const local = useSharedQuery("ListConnectors", (signal) => client!.api.listConnectors({}, { signal }), read, 30_000);
  const list = read && !local.error && !local.stale ? local.data : undefined;

  const legacy =
    project &&
    list?.accounts.some(
      (account) => (project.kind === "scratch" ? account.noProject : account.allProjects) === undefined,
    );

  return {
    online,
    enabled: read,
    error: read && local.error,
    reload: local.reload,
    legacy,
    accounts:
      project && !legacy ? list?.accounts.filter((account) => taskConnectorGranted(account, project)) : undefined,
    types: list?.types,
  };
}

function sessionNote(state: string) {
  if (state === "pending") return "Available next turn";

  if (state === "failed" || state === "unavailable" || state === "pending_removal") return "Tools unavailable";

  return "";
}

export function useAccessAccounts(scope: AccessScope, thread?: ui.Thread) {
  const { linked, project } = scope;
  const local = useProjectAccounts(scope, !thread);
  const remoteOnly = linked && !splitId(thread?.id ?? "").node;
  const panel = useThreadPanel(thread?.id ?? "", Boolean(thread && !remoteOnly && local.online));

  if (remoteOnly) return { notice: "Check account access in Canopy on the linked computer." };

  if (!local.online) return { notice: "Reconnect to check account access." };

  if (thread) {
    if (panel.error) return { retry: panel.reload };

    if (!panel.data || panel.stale) return { notice: "Checking access…" };

    if (panel.data.stale || panel.data.unavailable) return { notice: "Reconnect to check account access." };

    return {
      accounts: panel.data.connectors
        .filter((account) => account.granted && account.status === "connected")
        .map((account) => ({
          id: account.accountId,
          label: account.connectorName + " · " + account.accountLabel,
          note: sessionNote(account.sessionState),
        })),
    };
  }

  if (!project || project.archivedAt) return { notice: "Choose an active project to check account access." };

  if (local.error) return { retry: local.reload };

  if (local.legacy) return { notice: "Update the gateway to check account access." };

  if (!local.accounts) return { notice: "Checking access…" };

  return {
    accounts: local.accounts.map((account) => ({
      id: account.id,
      label:
        (local.types?.find((t) => t.id === account.connectorType)?.name ?? account.connectorType) +
        " · " +
        account.name,
      note: "",
    })),
  };
}
