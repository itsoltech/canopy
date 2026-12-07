<script lang="ts">
  import ConnectPrompt from "#lib/features/tracked/ConnectPrompt.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SourceNotices from "#lib/features/tracked/SourceNotices.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import {
    ISSUE_FILTERS,
    issueFeed,
    issueFilterGapsOnly,
    issueFiltered,
    issueNoAccounts,
  } from "./issue-feed.svelte.ts";
  import { issueGroupNames, issueNotices } from "./issue-groups.ts";

  /**
   * The wide Issues page without a chosen issue: the sidebar lists them, so it asks to pick one or says what the list
   * needs (an account, other filters, a retry). An empty list with computers or accounts it couldn't read says so
   * here too, since the sidebar may be closed.
   */
  let { loading = false }: { loading?: boolean } = $props();

  const feed = issueFeed;
  const filtered = $derived(issueFiltered(feed.filters) || !!feed.filters.query.trim());
  const ready = $derived(feed.status === "ready" && !feed.rows.length);

  const noAccounts = $derived(issueNoAccounts());
  const names = $derived(issueGroupNames(feed.rows, feed.sources, feed.homes));
  const notices = $derived(ready ? issueNotices(feed.sources, feed.homes, names) : []);
  const clearFirst = $derived(filtered && issueFilterGapsOnly());
</script>

{#if loading || feed.status === "idle" || (feed.status === "loading" && !feed.rows.length)}
  <div role="status" aria-label="Loading"><Skeleton class="h-40 w-full rounded-xl" /></div>
{:else if feed.status === "error" && !feed.rows.length}
  <EmptyState
    icon="circle-dot"
    title="Couldn't load issues"
    description={feed.error || "Check the connection, then retry."}
  >
    {#snippet action()}<Button onclick={() => void feed.refresh()}>Retry</Button>{/snippet}
  </EmptyState>
{:else if noAccounts}
  <ConnectPrompt
    icon="circle-dot"
    title="Connect an account to see issues"
    description="Canopy lists issues from your Linear, Jira and GitHub accounts."
    href="/connectors"
    label="Open Connectors"
  />
{:else if notices.length}
  <EmptyState
    icon="circle-dot"
    title="Issues may be missing"
    description={clearFirst
      ? "Some accounts can't apply these filters."
      : "Canopy couldn't read everything. Fix what's listed below, then retry."}
  >
    {#snippet action()}
      {#if clearFirst}
        <Button onclick={() => feed.setFilters(ISSUE_FILTERS)}>Clear filters</Button>
      {:else}
        <Button loading={feed.refreshing} onclick={() => void feed.refresh()}>Retry</Button>
      {/if}
    {/snippet}
  </EmptyState>
  <SourceNotices {notices} items="issues" class="mx-auto w-full max-w-lg" />
{:else if ready && filtered}
  <EmptyState
    icon="circle-dot"
    title="No issues match these filters"
    description="Try another state, project or account."
  >
    {#snippet action()}<Button onclick={() => feed.setFilters(ISSUE_FILTERS)}>Clear filters</Button>{/snippet}
  </EmptyState>
{:else if ready}
  <EmptyState
    icon="circle-dot"
    title="No open issues"
    description="Open issues from your connected accounts show here."
  />
{:else}
  <EmptyState
    icon="circle-dot"
    title="Choose an issue"
    description="Select one in the sidebar to see its details and start a thread."
  />
{/if}
