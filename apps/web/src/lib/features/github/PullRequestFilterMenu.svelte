<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { listedProjects, localProjectId } from "#lib/features/projects/project-list.ts";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import MenuSub from "#lib/shared/ui/MenuSub.svelte";
  import type { PullRequestState } from "./api.ts";
  import { pullRequestFeed } from "./pull-request-feed.svelte.ts";

  /** The filter menu of the pull request list: a state, linked rows only and, with several projects, one project. */
  const overview = useOverview();
  const filters = $derived(pullRequestFeed.filters);

  const states: readonly { value: PullRequestState; label: string }[] = [
    { value: "open", label: "Open" },
    { value: "draft", label: "Drafts" },
    { value: "merged", label: "Merged" },
    { value: "closed", label: "Closed" },
    { value: "all", label: "All" },
  ];

  const projects = $derived(
    listedProjects(overview.projectChoices).flatMap((project) => {
      const id = localProjectId(project) ?? project.projectIds[0] ?? project.id;

      return id ? [{ id, name: project.name }] : [];
    }),
  );

  const projectName = $derived(projects.find((project) => project.id === filters.projectId)?.name);
</script>

<MenuGroup label="State">
  {#each states as state (state.value)}
    <MenuCheckItem
      checked={filters.state === state.value}
      onselect={() => pullRequestFeed.setFilters({ state: state.value })}>{state.label}</MenuCheckItem
    >
  {/each}
</MenuGroup>
<MenuSeparator />
<MenuCheckItem
  type="checkbox"
  checked={filters.linked}
  onselect={() => pullRequestFeed.setFilters({ linked: !filters.linked })}>Linked to a thread</MenuCheckItem
>
{#if projects.length > 1 || filters.projectId}
  <MenuSeparator />
  <MenuSub label={projectName ? `Project: ${projectName}` : "Project"} icon="folder">
    <MenuCheckItem checked={!filters.projectId} onselect={() => pullRequestFeed.setFilters({ projectId: "" })}
      >All projects</MenuCheckItem
    >
    {#each projects as project (project.id)}
      <MenuCheckItem
        checked={filters.projectId === project.id}
        onselect={() => pullRequestFeed.setFilters({ projectId: project.id })}>{project.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
