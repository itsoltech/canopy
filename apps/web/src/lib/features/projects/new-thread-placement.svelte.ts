import { page } from "$app/state";
import type { ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";
import { defaultProject, defaultWorkspace, projectForWorkspace } from "./placement.ts";
import { recentThreadProject, rememberThreadProject } from "./recent-thread-project.ts";

interface PreferredPlacement {
  readonly defaultWorkspaceId: string;
  readonly recentProjectId: string | undefined;
}

interface Placement {
  scope: string;
  search: string;
  projectId: string;
  workspaceId?: string;
  manual?: boolean;
  awaiting?: PreferredPlacement | undefined;
}

function pinTo(scope: string, projectId: string, workspaceId: string | undefined): Placement {
  return { scope, search: page.url.search, projectId, ...(workspaceId && { workspaceId }) };
}

function preferredProject(projects: readonly ProjectChoice[], preference: PreferredPlacement) {
  const configured = projectForWorkspace(projects, preference.defaultWorkspaceId);

  if (configured) return { project: configured };
  const recentId = preference.recentProjectId;
  const recent = projects.find((project) => recentId && project.projectIds.includes(recentId));
  const awaiting = { ...preference, recentProjectId: recent ? undefined : recentId };

  return {
    project: recent,
    awaiting: awaiting.defaultWorkspaceId || awaiting.recentProjectId ? awaiting : undefined,
  };
}

function gatewayScope() {
  const capabilities = useGatewayCapabilities();
  const scope = $derived(capabilities?.clientPreferencesScope ?? "");
  let initial = $state<string>();
  let openedWithoutScope = $state(false);

  const waiting = $derived(
    !scope && (initial !== undefined || (!capabilities?.methods && capabilities?.state !== "unavailable")),
  );

  $effect.pre(() => {
    if (scope && initial === undefined) initial = scope;
    else if (!waiting && !scope) openedWithoutScope = true;
  });

  return {
    get scope() {
      return scope;
    },
    get waiting() {
      return waiting;
    },
    // Until negotiation the tab still has one authenticated BFF. Keep its first reads and picks when it recovers.
    get gitScope() {
      return openedWithoutScope && (!scope || scope === initial) ? "" : scope;
    },
    matches(pinned: string) {
      return pinned === scope || (!pinned && openedWithoutScope && scope === initial);
    },
  };
}

export function useNewThreadPlacement(pending: () => URLSearchParams, interacted: () => boolean) {
  const overview = useOverview();
  const settings = useSettings();
  const gateway = gatewayScope();
  const pendingRequestId = $derived(pending().get("clientRequestId"));

  // Sidebar links can select the project alone or an exact checkout.
  let placement = $state.raw<Placement>();

  const pinned = $derived(
    placement?.search === page.url.search && gateway.matches(placement.scope) ? placement : undefined,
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

  const first = $derived.by(() => {
    if (pinned || gateway.waiting || requested || requestedWorkspace || pendingRequestId) return undefined;

    return preferredProject(overview.projectChoices, {
      defaultWorkspaceId: settings.threadDefaults.workspaceId,
      recentProjectId: recentThreadProject(gateway.scope),
    });
  });

  const pinnedProject = $derived(pinned && overview.projectChoice(pinned.projectId));

  const late = $derived(
    pinned?.awaiting && pinnedProject && !interacted()
      ? preferredProject(overview.projectChoices, pinned.awaiting)
      : undefined,
  );

  const project = $derived.by(() => {
    if (gateway.waiting) return undefined;

    if (pendingRequestId) return overview.projectChoice(pending().get("projectId") ?? "");

    if (pinned) return late?.project ?? pinnedProject;

    if (requested) return overview.projectChoice(requested);

    if (requestedWorkspace) return projectForWorkspace(overview.projectChoices, requestedWorkspace);

    return first?.project ?? defaultProject({ projects: overview.projectChoices, threads: overview.threads.values() });
  });

  const defaults = $derived(
    effectiveDefaults(settings.threadDefaults, project ? settings.projectDefaults(project.id) : undefined),
  );

  const workspace = $derived.by(() => {
    if (!project) return undefined;

    const targetWorkspace =
      pending().get("workspaceId") ?? (!late?.project ? pinned?.workspaceId : undefined) ?? requestedWorkspace;

    if (targetWorkspace || pendingRequestId || linkedWorktree !== null)
      return project.workspaces.find((item) => item.id === targetWorkspace);

    return defaultWorkspace({
      project,
      threads: overview.threads.values(),
      defaultWorkspaceId: late?.project
        ? settings.projectDefaults(project.id).workspaceId || (pinned?.awaiting?.defaultWorkspaceId ?? "")
        : defaults.workspaceId,
      online: (id) => overview.worker(id)?.online ?? false,
    });
  });

  $effect.pre(() => {
    const scope = gateway.scope;
    const current = pinned;

    if (current && (current.scope !== scope || (current.awaiting && (!pinnedProject || interacted())))) {
      placement = { ...current, scope, awaiting: pinnedProject && !interacted() ? current.awaiting : undefined };

      return;
    }

    if ((scope && (webDrafts.scope !== scope || !webDrafts.ready)) || pendingRequestId || !project) return;

    if (current && !late?.project && (current.workspaceId || !workspace)) return;

    placement = {
      ...pinTo(scope, late?.project?.id ?? current?.projectId ?? requested ?? project.id, workspace?.id),
      ...(current?.manual && { manual: true }),
      awaiting: interacted() ? undefined : (late?.project ? late : (first ?? current))?.awaiting,
    };
  });

  function select(projectId: string, workspaceId: string | undefined) {
    placement = { ...pinTo(gateway.scope, projectId, workspaceId), manual: true };
  }

  return {
    get gitScope() {
      return gateway.gitScope;
    },
    get waitingForScope() {
      return gateway.waiting;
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
    pickProject(next: ProjectChoice) {
      rememberThreadProject(gateway.scope, next.id);
      select(next.id, project?.id === next.id ? workspace?.id : undefined);
    },
    pickWorkspace(next: ui.Workspace) {
      if (project) select(project.id, next.id);
    },
    remember(projectId: string) {
      rememberThreadProject(gateway.scope, projectId);
    },
    freeze() {
      if (pinned?.awaiting) placement = { ...pinned, awaiting: undefined };
    },
    reset: () => (placement = undefined),
  };
}
