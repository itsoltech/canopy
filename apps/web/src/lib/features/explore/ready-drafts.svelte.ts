import { AgentTool, PermissionMode, type ui } from "@canopy/contracts";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import type { ProjectChoice } from "@canopy/domain/projects";
import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
import type { ConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
import { chooseSetupWorker } from "#lib/features/onboarding/setup-state.ts";
import { matchesTaskConnector, taskConnectorGranted, taskToolReady } from "#lib/features/onboarding/task-access.ts";
import { taskModels } from "#lib/features/onboarding/task-setup.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { tasks, type DraftExample } from "./catalog.ts";

interface Placement {
  project: ProjectChoice;
  worker: ui.Worker;
}

function matchesProject(task: DraftExample, project: ProjectChoice, requested: string | undefined, linked: boolean) {
  if (project.archivedAt || (project.nodeId && !linked)) return false;

  if (!task.project && !task.connector) return project.kind === "scratch";

  if (project.kind !== "project" && !(project.kind === "scratch" && task.connector)) return false;

  if (!requested) return true;

  return linked ? project.projectIds.includes(requested) : project.id === requested;
}

/** Match TaskDraft's default choice on one actual workspace. Grants never travel to a linked computer. */
export function useReadyDrafts(access: ConnectorAccounts) {
  const overview = useOverview();
  const gateway = useGatewayCapabilities();
  const models = useModelCatalog();
  const settings = useSettings();

  const available = $derived.by(() => {
    void webDrafts.generation;
    const scope = gateway?.clientPreferencesScope;

    if (!scope || !gateway?.verified || gateway.state !== "ready" || !webDrafts.ready || webDrafts.scope !== scope)
      return false;
    const draft = webDrafts.get(newThreadDraftTarget, draftLimits(settings));

    return (
      !draft.locked &&
      !draft.reconciling &&
      !draft.files.blocker &&
      !draft.files.files.some((file) => file.status === "uploading")
    );
  });

  const online = $derived(overview.workers.filter((worker) => worker.online && !worker.revokedAt));
  const read = $derived(online.filter((w) => taskModels(w, models.of(w.id), PermissionMode.READ_ONLY).length));
  const ask = $derived(online.filter((w) => taskModels(w, models.of(w.id), PermissionMode.ASK).length));

  // Keep the No project default for connectors whenever that placement has access.
  const choices = $derived(
    overview.projectChoices.toSorted((a, b) => Number(b.kind === "scratch") - Number(a.kind === "scratch")),
  );

  function placement(task: DraftExample, requested: string | undefined): Placement | undefined {
    const linked = Boolean(!task.connector && gateway?.linkedComputers);
    const connector = task.connector;
    const tool = task.tool && (task.tool === "browser" ? AgentTool.BROWSER : AgentTool.DESKTOP);
    const candidates = connector || tool !== undefined ? ask : read;

    if (connector && (access.loading || access.error || !gateway?.supportsMethod("ListConnectors"))) return;

    for (const project of choices) {
      if (!matchesProject(task, project, requested, linked)) continue;

      if (
        connector &&
        !access.accounts.some(
          (account) => matchesTaskConnector(connector, account.connectorType) && taskConnectorGranted(account, project),
        )
      )
        continue;

      const eligible = candidates.filter(
        (worker) =>
          (!worker.nodeId || linked) &&
          (tool === undefined || taskToolReady(worker, tool)) &&
          project.workspaces.some(
            (ws) => ws.workerId === worker.id && (!connector || (ws.homeProjectId || ws.projectId) === project.id),
          ),
      );

      if (task.id === "other-computer") {
        const computers = eligible
          .filter((worker) => !models.refreshing.has(worker.id))
          .map((worker) => worker.nodeId || worker.hostname.toLowerCase());

        if (new Set(computers).size < 2) continue;
      }

      const worker = chooseSetupWorker(
        eligible,
        devicePreferences.view.onboardingWorkerId,
        models,
        gateway?.localDesktop ?? false,
      );

      if (worker && !models.refreshing.has(worker.id)) return { project, worker };
    }
  }

  return (requested: string | undefined) => {
    const results = new Map<string, Placement>();

    if (overview.connection !== "live" || !settings.loaded || !settings.moduleEnabled("threads") || !available)
      return results;

    for (const task of tasks) {
      if (task.destination) continue;
      const match = placement(task, requested);

      if (match) results.set(task.id, match);
    }

    return results;
  };
}
