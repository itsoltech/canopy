<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import ConfigNotices from "#lib/features/computers/ConfigNotices.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { sidebarQueries } from "#lib/features/navigation/sidebar-search.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { listedProjects } from "#lib/features/projects/project-list.ts";
  import ProjectList from "#lib/features/projects/ProjectList.svelte";
  import ReleaseLink from "#lib/features/release-plans/ReleaseLink.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  /**
   * The Projects view without a chosen project. From `lg` the sidebar lists the projects, so the page asks to pick
   * one; below it the sidebar sits in the drawer and the page lists them itself, with the sidebar's search.
   */
  const settings = useSettings();
  const overview = useOverview();
  const anyProject = $derived(listedProjects(overview.projectChoices).length > 0);
  const addProject = useAddProject();
  const wide = new MediaQuery("(min-width: 64rem)");
</script>

{#snippet add()}
  {#if addProject}<Button variant="primary" onclick={() => addProject.show({ openProject: true })}>Add project</Button
    >{/if}
{/snippet}

<ModulePage title="Projects">
  {#if wide.current}
    <EmptyState
      icon="folder"
      title={anyProject ? "No project open" : "No projects yet"}
      description={anyProject
        ? "Choose a project in the sidebar to manage its workspaces and settings."
        : "A project groups threads. Its workspaces are directories on your workers."}
      action={addProject ? add : undefined}
    />
  {:else}
    <ReleaseLink class="px-2" />
    <SearchField label="Search projects" placeholder="Search projects" bind:value={sidebarQueries.projects} />
    <SettingsGroup title="Projects" actions={addProject ? add : undefined}>
      <ProjectList variant="page" query={sidebarQueries.projects} />
    </SettingsGroup>
  {/if}
  <ConfigNotices
    match={(n) => ["project", "project_settings", "worktree_policy"].includes(n.kind)}
    onchange={() => void settings.reload()}
  />
</ModulePage>
