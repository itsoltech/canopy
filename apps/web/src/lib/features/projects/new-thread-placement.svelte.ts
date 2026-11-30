import { page } from "$app/state";
import type { ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";
import { defaultProject, defaultWorkspace } from "./placement.ts";
import { recentThreadProject, rememberThreadProject } from "./recent-thread-project.ts";

interface Placement {
  scope: string;
  search: string;
  projectId: string;
  workspaceId?: string;
  manual?: boolean;
}

export function useNewThreadPlacement(pending: () => URLSearchParams) {
  const overview = useOverview();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const pendingRequestId = $derived(pending().get("clientRequestId"));

  const scope = $derived(capabilities?.clientPreferencesScope ?? "");
  const waitingForScope = $derived(!scope && capabilities?.state !== "unavailable");
  let negotiatedScope = $state(false);

  // Sidebar links can select the project alone or an exact checkout.
  let placement = $state.raw<Placement>();

  const pinned = $derived(
    placement?.search === page.url.search &&
      (placement.scope === scope || (!negotiatedScope && !placement.scope && placement.manual))
      ? placement
      : undefined,
  );

  const requested = $derived(pinned?.manual ? null : page.url.searchParams.get("project"));
  const requestedWorkspace = $derived(pinned?.manual ? null : page.url.searchParams.get("workspace"));

  const linkedWorktree = $derived(
    pendingRequestId
      ? pending().get("worktreeId") || null
      : pinned?.manual
        ? null
        : page.url.searchParams.get("worktree"),
  );

  const project = $derived.by(() => {
    if (waitingForScope) return undefined;

    if (pendingRequestId) return overview.projectChoice(pending().get("projectId") ?? "");

    if (pinned) return overview.projectChoice(pinned.projectId);

    if (requested) return overview.projectChoice(requested);

    if (requestedWorkspace)
      return overview.projectChoices.find((choice) => choice.workspaces.some((item) => item.id === requestedWorkspace));

    return defaultProject({
      projects: overview.projectChoices,
      threads: overview.threads.values(),
      defaultWorkspaceId: settings.threadDefaults.workspaceId,
      recentProjectId: scope ? recentThreadProject(scope) : undefined,
    });
  });

  const defaults = $derived(
    effectiveDefaults(settings.threadDefaults, project ? settings.projectDefaults(project.id) : undefined),
  );

  const workspace = $derived.by(() => {
    if (!project) return undefined;

    const pinnedWorkspace = pinned && project.projectIds.includes(pinned.projectId) ? pinned.workspaceId : undefined;
    const targetWorkspace = pending().get("workspaceId") ?? pinnedWorkspace ?? requestedWorkspace;
    const pick = project.workspaces.find((w) => w.id === targetWorkspace);

    if (targetWorkspace || pendingRequestId || linkedWorktree !== null) return pick;

    return defaultWorkspace({
      project,
      threads: overview.threads.values(),
      defaultWorkspaceId: defaults.workspaceId,
      online: (id) => overview.worker(id)?.online ?? false,
    });
  });

  // Resolve defaults once per form. Overview updates still change availability and the available options.
  $effect.pre(() => {
    if (scope && !negotiatedScope) {
      if (pinned?.manual && !pinned.scope) {
        rememberThreadProject(scope, pinned.projectId);
        placement = { ...pinned, scope };
      }

      negotiatedScope = true;
    }

    if ((scope && (webDrafts.scope !== scope || !webDrafts.ready)) || pendingRequestId || !project) return;
    const selected = pinned && project.projectIds.includes(pinned.projectId) ? pinned : undefined;

    if (selected && (selected.workspaceId || !workspace)) return;

    placement = {
      scope,
      search: page.url.search,
      projectId: selected?.projectId ?? requested ?? project.id,
      ...(workspace && { workspaceId: workspace.id }),
      ...(selected?.manual && { manual: true }),
    };
  });

  const pickProject = (next: ProjectChoice) => {
    const sameProject = project?.id === next.id;

    if (scope) rememberThreadProject(scope, next.id);
    placement = {
      scope,
      search: page.url.search,
      projectId: next.id,
      ...(sameProject && workspace && { workspaceId: workspace.id }),
      manual: true,
    };
  };

  const pickWorkspace = (next: ui.Workspace) => {
    if (!project) return;
    placement = { scope, search: page.url.search, projectId: project.id, workspaceId: next.id, manual: true };
  };

  return {
    get scope() {
      return scope;
    },
    get waitingForScope() {
      return waitingForScope;
    },
    get project() {
      return project;
    },
    get workspace() {
      return workspace;
    },
    get defaults() {
      return defaults;
    },
    get linkedWorktree() {
      return linkedWorktree;
    },
    get hasTarget() {
      return Boolean(pinned || requested || requestedWorkspace);
    },
    get missingWorkspace() {
      return Boolean(project && !workspace && (requestedWorkspace || pinned?.workspaceId || linkedWorktree !== null));
    },
    pickProject,
    pickWorkspace,
    reset: () => (placement = undefined),
  };
}
