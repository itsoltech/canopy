<script lang="ts">
  import { clearFilters, countActive } from "#lib/features/tracked/filter-model.ts";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import MenuSub from "#lib/shared/ui/MenuSub.svelte";
  import { issueFeed, issueMemory, type IssuePane } from "./issue-feed.svelte.ts";
  import { providerName, STATES, TRACKERS } from "./issue-filters.ts";
  import type { IssueAssignee } from "./issues-api.ts";

  /**
   * The filter menu of the issue list. It mirrors every quick chip and adds the rest: a state, who the issue is
   * assigned to, issues the owner created, and with several to choose from one tracker, account, project or GitHub
   * repository. Choices that can't apply together clear each other (`IssuePane.setFilters`), and the lists come from
   * the widest read so far, so a choice never shortens them. Filters the gateway can't apply don't show.
   */
  let { pane }: { pane: IssuePane } = $props();

  const filters = $derived(issueFeed.filters);
  const capabilities = $derived(issueMemory.capabilities);

  const assignees: readonly { value: IssueAssignee; label: string }[] = [
    { value: "all", label: "Anyone" },
    { value: "me", label: "Assigned to me" },
    { value: "unassigned", label: "Unassigned" },
  ];

  const trackers = $derived(
    TRACKERS.filter((tracker) => issueMemory.accounts.some((account) => account.provider === tracker.value)),
  );

  const repositories = $derived(issueMemory.repositories);
  const assigneeName = $derived(assignees.find((entry) => entry.value === filters.assignee)?.label);
  const projectName = $derived(filters.projectId ? pane.names.project(filters.projectId) : undefined);
  const accountName = $derived(filters.sourceId ? pane.names.account(filters.sourceId) : undefined);

  const showAuthor = $derived(capabilities?.author !== false || filters.author !== "all");
  const showTracker = $derived((capabilities?.provider !== false && trackers.length > 1) || filters.provider !== "all");
  const showAccount = $derived(pane.accounts.length > 1 || !!filters.sourceId);
  const showProject = $derived(pane.projects.length > 0 || !!filters.projectId);

  const showRepository = $derived(
    (capabilities?.repository !== false &&
      (repositories.length > 1 || (repositories.length > 0 && trackers.length > 1))) ||
      !!filters.repository,
  );

  const count = $derived(countActive(filters, pane.model));
</script>

<MenuGroup label="State">
  {#each STATES as state (state.value)}
    <MenuCheckItem checked={filters.state === state.value} onselect={() => pane.setFilters({ state: state.value })}
      >{state.label}</MenuCheckItem
    >
  {/each}
</MenuGroup>
<MenuSeparator />
<MenuSub label={filters.assignee === "all" ? "Assignee" : `Assignee: ${assigneeName}`} icon="user">
  {#each assignees as entry (entry.value)}
    <MenuCheckItem
      checked={filters.assignee === entry.value}
      onselect={() => pane.setFilters({ assignee: entry.value })}>{entry.label}</MenuCheckItem
    >
  {/each}
</MenuSub>
{#if showAuthor}
  <MenuCheckItem
    type="checkbox"
    checked={filters.author === "me"}
    onselect={() => pane.setFilters({ author: filters.author === "me" ? "all" : "me" })}>Created by me</MenuCheckItem
  >
{/if}
{#if showTracker || showAccount || showProject || showRepository}
  <MenuSeparator />
{/if}
{#if showTracker}
  <MenuSub
    label={filters.provider === "all" ? "Tracker" : `Tracker: ${providerName(filters.provider)}`}
    icon="circle-dot"
  >
    <MenuCheckItem checked={filters.provider === "all"} onselect={() => pane.setFilters({ provider: "all" })}
      >All trackers</MenuCheckItem
    >
    {#each trackers as tracker (tracker.value)}
      <MenuCheckItem
        checked={filters.provider === tracker.value}
        onselect={() => pane.setFilters({ provider: tracker.value })}>{tracker.label}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if showAccount}
  <MenuSub label={accountName ? `Account: ${accountName}` : "Account"} icon="plug">
    <MenuCheckItem checked={!filters.sourceId} onselect={() => pane.setFilters({ sourceId: "" })}
      >All accounts</MenuCheckItem
    >
    {#each pane.accounts as account (account.id)}
      <MenuCheckItem
        checked={filters.sourceId === account.id}
        onselect={() => pane.setFilters({ sourceId: account.id })}>{account.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if showProject}
  <MenuSub label={projectName ? `Project: ${projectName}` : "Project"} icon="folder">
    <MenuCheckItem checked={!filters.projectId} onselect={() => pane.setFilters({ projectId: "" })}
      >All projects</MenuCheckItem
    >
    {#each pane.projects as project (project.id)}
      <MenuCheckItem
        checked={filters.projectId === project.id}
        onselect={() => pane.setFilters({ projectId: project.id })}>{project.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if showRepository}
  <MenuSub label={filters.repository ? `Repository: ${filters.repository}` : "Repository"} icon="github">
    <MenuCheckItem checked={!filters.repository} onselect={() => pane.setFilters({ repository: "" })}
      >All repositories</MenuCheckItem
    >
    {#each repositories as repository (repository)}
      <MenuCheckItem
        checked={filters.repository === repository.toLowerCase()}
        onselect={() => pane.setFilters({ repository: repository.toLowerCase() })}>{repository}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if count > 0}
  <MenuSeparator />
  <MenuItem icon="x-mark" onselect={() => pane.setFilters(clearFilters(pane.model))}>Clear filters</MenuItem>
{/if}
