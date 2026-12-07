<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import { ALL_ISSUES, issueFeed, type MissingIssue } from "./issue-feed.svelte.ts";

  /**
   * An issue chosen by its address that the loaded list doesn't have, and the one step that may find it: other
   * filters, the next page, or reading its computer and accounts again.
   */
  let { reason, homeId }: { reason: Exclude<MissingIssue, "gone">; homeId: string } = $props();

  const feed = issueFeed;

  const computer = $derived(
    homeId ? feed.homes.find((home) => home.homeId === homeId)?.label || "its computer" : "this computer",
  );

  const description = $derived(
    reason === "filtered"
      ? "The current filters may hide it."
      : reason === "more"
        ? "It may be on a later page."
        : `Canopy couldn't read every account on ${computer}, so it may be missing.`,
  );
</script>

<EmptyState icon="circle-dot" title="Issue not in the list" {description}>
  {#snippet action()}
    {#if reason === "filtered"}
      <Button onclick={() => feed.setFilters(ALL_ISSUES)}>Show all issues</Button>
    {:else if reason === "more"}
      <Button loading={feed.loadingMore} onclick={() => void feed.more()}>Load more</Button>
    {:else}
      <Button loading={feed.refreshing} onclick={() => void feed.refresh()}>Retry</Button>
    {/if}
  {/snippet}
</EmptyState>
