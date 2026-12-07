<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TrackedFilters from "#lib/features/tracked/TrackedFilters.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import { issueFeed, issueFiltered, issueRowKey } from "./issue-feed.svelte.ts";
  import IssueFilterMenu from "./IssueFilterMenu.svelte";
  import IssueResults from "./IssueResults.svelte";

  /**
   * The Issues view's sidebar: search and filters, then the issues of every connected account on this computer and
   * linked ones. It works with the Threads module off; only starting a thread needs it.
   */
  let { header }: { header: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/issues") : true);
  const feed = issueFeed;

  const currentKey = $derived.by(() => {
    const issue = page.url.pathname === "/issues" ? page.url.searchParams.get("issue") : null;

    return issue ? issueRowKey({ homeId: page.url.searchParams.get("home") ?? "", canonicalKey: issue }) : undefined;
  });

  $effect(() => {
    if (listed) return feed.use();
  });
</script>

{#snippet menu()}<IssueFilterMenu />{/snippet}

<div class="relative isolate shrink-0">
  {@render header()}
  {#if listed !== false}
    <div class="sidebar-foreground sidebar-inset pb-2">
      <TrackedFilters
        bind:query={() => feed.filters.query, (query) => feed.setFilters({ query })}
        label="Search issues"
        filterLabel="Filter issues"
        filtered={issueFiltered(feed.filters)}
        refreshing={feed.refreshing}
        onrefresh={() => void feed.refresh()}
        {menu}
      />
    </div>
  {/if}
</div>

<nav class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3" aria-label="Issues">
  {#if listed === undefined}
    <div class="grid gap-2 p-2" role="status" aria-label="Loading">
      <Skeleton class="h-10" /><Skeleton class="h-10" />
    </div>
  {:else if listed}
    <IssueResults {currentKey} />
  {:else}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      Update Canopy on your gateway to list issues here.
    </p>
  {/if}
</nav>
