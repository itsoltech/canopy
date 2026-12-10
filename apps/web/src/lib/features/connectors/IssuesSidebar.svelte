<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ListStatusBar from "#lib/features/tracked/ListStatusBar.svelte";
  import TrackedPane from "#lib/features/tracked/TrackedPane.svelte";
  import TrackedToolbar from "#lib/features/tracked/TrackedToolbar.svelte";
  import { issueFeed, issueRowKey, IssuePane } from "./issue-feed.svelte.ts";
  import IssueFilterMenu from "./IssueFilterMenu.svelte";
  import IssueResults from "./IssueResults.svelte";

  /**
   * The Issues view's sidebar: search and filters, then the issues of every connected account on this computer and
   * linked ones, and a status bar that says how fresh they are and what could not be read. It works with the Threads
   * module off; only starting a thread needs it.
   */
  let { header }: { header: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/issues") : true);
  const feed = issueFeed;
  const overview = useOverview();
  const pane = new IssuePane(() => overview.projectChoices);

  const currentKey = $derived.by(() => {
    const issue = page.url.pathname === "/issues" ? page.url.searchParams.get("issue") : null;

    return issue ? issueRowKey({ homeId: page.url.searchParams.get("home") ?? "", canonicalKey: issue }) : undefined;
  });

  $effect(() => {
    if (listed) return feed.use();
  });
</script>

{#snippet menu()}<IssueFilterMenu {pane} />{/snippet}

{#snippet toolbar()}
  <TrackedToolbar
    bind:query={() => feed.filters.query, (query) => feed.setFilters({ query })}
    bind:menuOpen={pane.menuOpen}
    label="Search issues"
    filterLabel="Filter issues"
    model={pane.model}
    filters={feed.filters}
    onchange={(next) => pane.setFilters(next)}
    refreshing={feed.manual}
    onrefresh={() => void feed.refresh()}
    {menu}
  />
{/snippet}

{#snippet status()}
  <ListStatusBar
    bind:open={pane.statusOpen}
    items="issues"
    loading={listed === undefined || (!feed.rows.length && (feed.status === "loading" || feed.status === "idle"))}
    syncing={feed.syncing}
    manual={feed.manual}
    failed={!!feed.lastError}
    freshness={feed.freshness}
    groups={pane.groups}
    handlers={pane.handlers}
  />
{/snippet}

<TrackedPane
  variant="sidebar"
  label="Issues"
  {header}
  toolbar={listed !== false ? toolbar : undefined}
  status={listed !== false ? status : undefined}
>
  {#if listed === false}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      Update Canopy on your gateway to list issues here.
    </p>
  {:else}
    <IssueResults {pane} {currentKey} loading={listed === undefined} />
  {/if}
</TrackedPane>
