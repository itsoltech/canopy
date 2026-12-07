<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { listedProjects, localProjectId } from "#lib/features/projects/project-list.ts";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import MenuSub from "#lib/shared/ui/MenuSub.svelte";
  import { splitId } from "@canopy/domain/computers";
  import { filtersFit, issueFeed, issueMemory, providerName } from "./issue-feed.svelte.ts";
  import { accountHint, computerHint, distinctNames, kindName } from "./issue-groups.ts";
  import type { IssueState } from "./issues-api.ts";

  /**
   * The filter menu of the issue list: a state, issues assigned to the owner, one project (the list also has issues
   * outside it) and, with several, one account. A project and an account that can't apply together (`filtersFit`)
   * exclude each other, so choosing one clears the other.
   */
  const overview = useOverview();
  const filters = $derived(issueFeed.filters);

  const states: readonly { value: IssueState; label: string }[] = [
    { value: "open", label: "Open" },
    { value: "closed", label: "Closed" },
    { value: "all", label: "All" },
  ];

  const projects = $derived(
    listedProjects(overview.projectChoices).flatMap((project) => {
      const id = localProjectId(project) ?? project.projectIds[0] ?? project.id;

      // The computers of this record's workspaces: a shared project has a partner's workspaces under the same id,
      // while a partner's own project merged by Git origin keeps its own record.
      const nodes = [
        splitId(id).node ?? "",
        ...project.workspaces.flatMap((workspace) =>
          workspace.projectId === id ? [splitId(workspace.workerId).node ?? ""] : [],
        ),
      ];

      return id ? [{ id, name: project.name, nodes }] : [];
    }),
  );

  // One entry per account and computer, also for a Jira account with several sites; alike names get told apart.
  const accounts = $derived.by(() => {
    const homes = new Set(issueMemory.accounts.map((account) => account.homeId));

    const names = distinctNames(
      issueMemory.accounts.map((account) => {
        const name = account.label || providerName(account.provider);
        const computer = account.homeLabel || (account.homeId ? "Linked computer" : "This computer");

        return {
          key: account.sourceId,
          name: homes.size > 1 ? `${name} · ${computer}` : name,
          hints: [computer, computerHint(account.sourceId), kindName(account), accountHint(account.sourceId)],
        };
      }),
    );

    return [...names].map(([id, name]) => ({ id, name })).toSorted((a, b) => a.name.localeCompare(b.name));
  });

  const nodesOf = (projectId: string) => projects.find((project) => project.id === projectId)?.nodes ?? [];

  const projectName = $derived(projects.find((project) => project.id === filters.projectId)?.name);
  const accountName = $derived(accounts.find((account) => account.id === filters.sourceId)?.name);

  const chooseProject = (projectId: string) =>
    issueFeed.setFilters({
      projectId,
      ...(!filtersFit(projectId, filters.sourceId, nodesOf(projectId)) && { sourceId: "" }),
    });

  const chooseAccount = (sourceId: string) =>
    issueFeed.setFilters({
      sourceId,
      ...(!filtersFit(filters.projectId, sourceId, nodesOf(filters.projectId)) && { projectId: "" }),
    });
</script>

<MenuGroup label="State">
  {#each states as state (state.value)}
    <MenuCheckItem checked={filters.state === state.value} onselect={() => issueFeed.setFilters({ state: state.value })}
      >{state.label}</MenuCheckItem
    >
  {/each}
</MenuGroup>
<MenuSeparator />
<MenuCheckItem
  type="checkbox"
  checked={filters.assignee === "me"}
  onselect={() => issueFeed.setFilters({ assignee: filters.assignee === "me" ? "all" : "me" })}
  >Assigned to me</MenuCheckItem
>
{#if projects.length || filters.projectId || accounts.length > 1 || filters.sourceId}
  <MenuSeparator />
{/if}
{#if projects.length || filters.projectId}
  <MenuSub label={projectName ? `Project: ${projectName}` : "Project"} icon="folder">
    <MenuCheckItem checked={!filters.projectId} onselect={() => chooseProject("")}>All projects</MenuCheckItem>
    {#each projects as project (project.id)}
      <MenuCheckItem checked={filters.projectId === project.id} onselect={() => chooseProject(project.id)}
        >{project.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
{#if accounts.length > 1 || filters.sourceId}
  <MenuSub label={accountName ? `Account: ${accountName}` : "Account"} icon="plug">
    <MenuCheckItem checked={!filters.sourceId} onselect={() => chooseAccount("")}>All accounts</MenuCheckItem>
    {#each accounts as account (account.id)}
      <MenuCheckItem checked={filters.sourceId === account.id} onselect={() => chooseAccount(account.id)}
        >{account.name}</MenuCheckItem
      >
    {/each}
  </MenuSub>
{/if}
