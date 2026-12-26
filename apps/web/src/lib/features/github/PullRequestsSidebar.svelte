<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ListStatusBar from "#lib/features/tracked/ListStatusBar.svelte";
  import type { NoticeHandlers } from "#lib/features/tracked/source-groups.ts";
  import TrackedPane from "#lib/features/tracked/TrackedPane.svelte";
  import TrackedToolbar from "#lib/features/tracked/TrackedToolbar.svelte";
  import {
    clearPullRequestFilters,
    pullRequestCatalogue,
    pullRequestFeed,
    pullRequestNoticeGroups,
  } from "./pull-request-feed.svelte.ts";
  import { projectOptions, pullRequestFilterModel } from "./pull-request-filters.ts";
  import PullRequestFilterMenu from "./PullRequestFilterMenu.svelte";
  import PullRequestResults from "./PullRequestResults.svelte";

  /**
   * The pull request list of the Pull requests view: search and filters, the pull requests of every project's GitHub
   * repositories on this computer and linked ones, and a status bar for what could not be read. It is the view's
   * sidebar from `lg` and its page below. It works with the Threads module off; only thread actions need it.
   */
  let { header, variant = "sidebar" }: { header?: Snippet | undefined; variant?: "sidebar" | "page" } = $props();

  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const listed = $derived(capabilities ? capabilities.confirms("/pull-requests") : true);
  const feed = pullRequestFeed;
  let menuOpen = $state(false);
  let statusOpen = $state(false);

  const projects = $derived(projectOptions(overview.projectChoices));

  const model = $derived(
    pullRequestFilterModel(pullRequestCatalogue.capabilities, {
      project: (id) => projects.find((project) => project.id === id)?.name,
      repository: (name) => pullRequestCatalogue.repositories.find((candidate) => candidate.toLowerCase() === name),
    }),
  );

  const groups = $derived(listed ? pullRequestNoticeGroups() : []);

  const handlers: NoticeHandlers = {
    onretry: (sourceIds) => void feed.retry(sourceIds),
    onfilter: () => (menuOpen = true),
    onclear: (keys) => clearPullRequestFilters(keys),
  };

  const loading = $derived(!feed.rows.length && (listed === undefined || ["idle", "loading"].includes(feed.status)));

  $effect(() => {
    if (listed) return feed.use();
  });
</script>

{#snippet menu()}<PullRequestFilterMenu />{/snippet}

{#snippet toolbar()}
  <TrackedToolbar
    bind:query={() => feed.filters.query, (query) => feed.setFilters({ query })}
    bind:menuOpen
    label="Search pull requests"
    filterLabel="Filter pull requests"
    {model}
    filters={feed.filters}
    onchange={(next) => feed.setFilters(next)}
    refreshing={feed.manual}
    onrefresh={() => void feed.refresh()}
    {menu}
  />
{/snippet}

{#snippet status()}
  <ListStatusBar
    items="pull requests"
    {loading}
    syncing={feed.syncing}
    manual={feed.manual}
    failed={!!feed.lastError}
    freshness={feed.freshness}
    {groups}
    {handlers}
    bind:open={statusOpen}
  />
{/snippet}

<TrackedPane
  {variant}
  label="Pull requests"
  {header}
  toolbar={listed === false ? undefined : toolbar}
  status={listed === false ? undefined : status}
>
  {#if listed === false}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      Update Canopy on your gateway to list pull requests here.
    </p>
  {:else}
    <PullRequestResults
      {variant}
      currentId={page.params.id}
      {groups}
      {handlers}
      loading={listed === undefined}
      onstatus={() => (statusOpen = true)}
    />
  {/if}
</TrackedPane>
