<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { sidebarQueries } from "#lib/features/navigation/sidebar-search.svelte.ts";
  import SidebarSearch from "#lib/features/navigation/SidebarSearch.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { useAddProject } from "./add/add-project.svelte.ts";
  import ProjectList from "./ProjectList.svelte";
  import ReleaseLink from "#lib/features/release-plans/ReleaseLink.svelte";

  /** The Projects view's sidebar: search, the action that adds a project, and the projects of every linked computer. */
  let { header }: { header: Snippet } = $props();

  const addProject = useAddProject();
</script>

<div class="relative isolate shrink-0">
  {@render header()}
  <div class="sidebar-foreground sidebar-inset flex items-center pb-2">
    <SidebarSearch label="Search projects" bind:value={sidebarQueries.projects} />
    {#if addProject}<IconButton
        icon="folder-plus"
        label="Add project"
        tooltipOptions={{ hotkey: keybindings.get("new-project")[0] }}
        onclick={() => addProject.show({ openProject: true })}
      />{/if}
  </div>
</div>

<nav class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3" aria-label="Projects">
  <ReleaseLink class="sidebar-row sidebar-row-padding" />
  <ProjectList variant="sidebar" query={sidebarQueries.projects} current={page.params.projectId} />
</nav>
