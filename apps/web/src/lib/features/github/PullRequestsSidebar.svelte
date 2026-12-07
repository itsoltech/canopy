<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TrackedFilters from "#lib/features/tracked/TrackedFilters.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import { pullRequestFeed } from "./pull-request-feed.svelte.ts";
  import PullRequestFilterMenu from "./PullRequestFilterMenu.svelte";
  import PullRequestResults from "./PullRequestResults.svelte";

  /**
   * The Pull requests view's sidebar: search and filters, then the pull requests of every project's GitHub
   * repositories on this computer and linked ones. It works with the Threads module off; only thread actions need it.
   */
  let { header }: { header: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/pull-requests") : true);
  const feed = pullRequestFeed;

  $effect(() => {
    if (listed) return feed.use();
  });
</script>

{#snippet menu()}<PullRequestFilterMenu />{/snippet}

<div class="relative isolate shrink-0">
  {@render header()}
  {#if listed !== false}
    <div class="sidebar-foreground sidebar-inset pb-2">
      <TrackedFilters
        bind:query={() => feed.filters.query, (query) => feed.setFilters({ query })}
        label="Search pull requests"
        filterLabel="Filter pull requests"
        filtered={feed.filters.state !== "open" || feed.filters.linked || !!feed.filters.projectId}
        refreshing={feed.refreshing}
        onrefresh={() => void feed.refresh()}
        {menu}
      />
    </div>
  {/if}
</div>

<nav
  class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3"
  aria-label="Pull requests"
>
  {#if listed === undefined}
    <div class="grid gap-2 p-2" role="status" aria-label="Loading">
      <Skeleton class="h-10" /><Skeleton class="h-10" />
    </div>
  {:else if listed}
    <PullRequestResults currentId={page.params.id} />
  {:else}
    <p class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      Update Canopy on your gateway to list pull requests here.
    </p>
  {/if}
</nav>
