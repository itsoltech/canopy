<script lang="ts">
  import { goto } from "$app/navigation";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import ConfigNotices from "#lib/features/computers/ConfigNotices.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ProjectAvatar from "#lib/shared/ui/ProjectAvatar.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";

  /**
   * Projects of every linked computer, merged by Git origin like the pickers. Each row names where it has
   * workspaces. Shared fields open on this computer; workspace paths stay at their worker's home.
   */
  const overview = useOverview();
  const settings = useSettings();
  const addProject = useAddProject();

  const projects = $derived(overview.projectChoices.filter((p) => p.kind !== "scratch"));

  /** "This computer · Studio", or the workers' names while no computers are linked. */
  const places = (project: ProjectChoice) => {
    if (project.workspaces.length === 0) return "No workspaces yet";
    const workers = project.workspaces.map((w) => overview.worker(w.workerId));

    if (overview.computers.size === 0)
      return [...new Set(workers.map((worker) => worker?.name ?? "Unknown worker"))].join(" · ");

    const nodes = [...new Set(workers.map((worker) => worker?.nodeId ?? ""))].sort(
      (a, b) => Number(Boolean(a)) - Number(Boolean(b)),
    );

    return nodes.map((node) => overview.machine(node) ?? "This computer").join(" · ");
  };

  const localId = (project: ProjectChoice) => project.projectIds.find((id) => !id.includes("~"));

  function projectAction(action: string, href: string | undefined) {
    if (action !== "project.open") return false;

    if (href) void goto(href);

    return true;
  }
</script>

<SettingsGroup title="Projects">
  {#snippet actions()}
    <Button variant="primary" onclick={() => addProject?.show({ openProject: true })}>Add project</Button>
  {/snippet}
  {#each projects as project (project.id)}
    {@const id = localId(project)}
    {@const href = id && `/settings/projects/${id}`}
    {@const away = overview.projectAway(project)}
    <PluginPoint
      target="projects.listRow"
      model={{ title: project.name, canOpen: Boolean(href), offline: Boolean(away) }}
      instance={project.id}
      preserveOriginal={Boolean(href)}
      onaction={(action) => projectAction(action, href)}
    >
      <SettingsRow
        title={project.name}
        description={away ?? places(project)}
        class={away ? "opacity-50" : undefined}
        {href}
      >
        {#snippet leading()}<ProjectAvatar
            name={project.name}
            color={project.color}
            imageBase64={project.imageBase64}
          />{/snippet}
      </SettingsRow>
    </PluginPoint>
  {:else}
    <SettingsRow
      title="No projects yet"
      description="A project groups threads. Its workspaces are directories on your workers."
    />
  {/each}
</SettingsGroup>
<ConfigNotices
  match={(n) => ["project", "project_settings", "worktree_policy"].includes(n.kind)}
  onchange={() => void settings.reload()}
/>
