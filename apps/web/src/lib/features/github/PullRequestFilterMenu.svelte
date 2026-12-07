<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { countActive } from "#lib/features/tracked/filter-model.ts";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import MenuSub from "#lib/shared/ui/MenuSub.svelte";
  import { clearPullRequestFilters, pullRequestCatalogue, pullRequestFeed } from "./pull-request-feed.svelte.ts";
  import {
    PR_CHECKS,
    PR_FILTERS,
    PR_INVOLVEMENTS,
    PR_REVIEWS,
    PR_STATES,
    projectOptions,
    type PullRequestFilters,
  } from "./pull-request-filters.ts";

  /**
   * The pull request list's filter menu. It mirrors every quick chip and offers every dimension: state, involvement,
   * review, checks, linked rows, and with several of them a project and a repository. A dimension the gateway can't
   * apply is left out; `Clear filters` comes last while any filter is on.
   */
  const overview = useOverview();
  const feed = pullRequestFeed;
  const filters = $derived(feed.filters);
  const can = $derived(pullRequestCatalogue.capabilities);
  const set = (next: Partial<PullRequestFilters>) => feed.setFilters(next);

  const projects = $derived(projectOptions(overview.projectChoices));

  const projectName = $derived(projects.find((project) => project.id === filters.projectId)?.name);
  const repositories = $derived(pullRequestCatalogue.repositories);
  const count = $derived(countActive(filters, { defaults: PR_FILTERS, ignored: ["query"] }));

  // A dimension shows while the gateway may apply it, and always while it is on, so it can be turned off.
  const show = $derived({
    involvement: can?.involvement !== false || filters.involvement !== "all",
    reviewStatus: can?.reviewStatus !== false || filters.reviewStatus !== "all",
    checksStatus: can?.checksStatus !== false || filters.checksStatus !== "all",
    linkedOnly: can?.linkedOnly !== false || filters.linkedOnly,
    project: projects.length > 1 || !!filters.projectId,
    repository: (can?.repository !== false && repositories.length > 1) || !!filters.repository,
  });

  /** A sub-menu's label names its value when one is chosen (`Review: Approved`). */
  const subLabel = (dimension: string, value: string, choices: readonly { value: string; label: string }[]) => {
    const choice = choices.find((candidate) => candidate.value === value);

    return value === "all" || !choice ? dimension : `${dimension}: ${choice.label}`;
  };
</script>

<MenuGroup label="State">
  {#each PR_STATES as state (state.value)}
    <MenuCheckItem checked={filters.state === state.value} onselect={() => set({ state: state.value })}
      >{state.label}</MenuCheckItem
    >
  {/each}
</MenuGroup>
{#if show.involvement || show.reviewStatus || show.checksStatus || show.linkedOnly}
  <MenuSeparator />
{/if}
{#if show.involvement}
  <MenuSub label={subLabel("Involvement", filters.involvement, PR_INVOLVEMENTS)} icon="user">
    {#each PR_INVOLVEMENTS as choice (choice.value)}
      <MenuCheckItem
        checked={filters.involvement === choice.value}
        description={choice.description}
        onselect={() => set({ involvement: choice.value })}>{choice.label}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if show.reviewStatus}
  <MenuSub label={subLabel("Review", filters.reviewStatus, PR_REVIEWS)} icon="eye">
    {#each PR_REVIEWS as choice (choice.value)}
      <MenuCheckItem
        checked={filters.reviewStatus === choice.value}
        onselect={() => set({ reviewStatus: choice.value })}>{choice.label}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if show.checksStatus}
  <MenuSub label={subLabel("Checks", filters.checksStatus, PR_CHECKS)} icon="check-circle">
    {#each PR_CHECKS as choice (choice.value)}
      <MenuCheckItem
        checked={filters.checksStatus === choice.value}
        onselect={() => set({ checksStatus: choice.value })}>{choice.label}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if show.linkedOnly}
  <MenuCheckItem type="checkbox" checked={filters.linkedOnly} onselect={() => set({ linkedOnly: !filters.linkedOnly })}
    >Linked to a thread</MenuCheckItem
  >
{/if}
{#if show.project || show.repository}
  <MenuSeparator />
{/if}
{#if show.project}
  <MenuSub label={projectName ? `Project: ${projectName}` : "Project"} icon="folder">
    <MenuCheckItem checked={!filters.projectId} onselect={() => set({ projectId: "" })}>All projects</MenuCheckItem>
    {#each projects as project (project.id)}
      <MenuCheckItem checked={filters.projectId === project.id} onselect={() => set({ projectId: project.id })}
        >{project.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if show.repository}
  <MenuSub label={filters.repository ? `Repository: ${filters.repository}` : "Repository"} icon="code-bracket">
    <MenuCheckItem checked={!filters.repository} onselect={() => set({ repository: "" })}
      >All repositories</MenuCheckItem
    >
    {#if filters.repository && !repositories.some((name) => name.toLowerCase() === filters.repository)}
      <MenuCheckItem checked onselect={() => set({ repository: filters.repository })}
        >{filters.repository}</MenuCheckItem
      >
    {/if}
    {#each repositories as repository (repository)}
      <MenuCheckItem
        checked={filters.repository === repository.toLowerCase()}
        onselect={() => set({ repository: repository.toLowerCase() })}>{repository}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if count > 0}
  <MenuSeparator />
  <MenuItem icon="x-mark" onselect={() => clearPullRequestFilters()}>Clear filters</MenuItem>
{/if}
