<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { pullRequestFeed } from "#lib/features/github/pull-request-feed.svelte.ts";
  import PullRequestsHome from "#lib/features/github/PullRequestsHome.svelte";
  import PullRequestsSidebar from "#lib/features/github/PullRequestsSidebar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  /**
   * The Pull requests view without a chosen pull request. From `lg` the sidebar lists them, so the page says what
   * applies (loading, an error, what the list needs, or to pick one); below it the sidebar sits in the drawer and
   * the page lists them itself.
   */
  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/pull-requests") : true);
  const feed = pullRequestFeed;
  const wide = new MediaQuery("(min-width: 64rem)");

  $effect(() => {
    if (listed && wide.current) return feed.use();
  });

  usePageTitle(() => ["Pull requests"]);
</script>

{#snippet update()}
  <EmptyState
    icon="git-pull-request"
    title="Update Canopy on your gateway"
    description="This gateway can't list pull requests. A pull request linked to a thread still opens from that thread."
  />
{/snippet}

{#if wide.current}
  <ModulePage title="Pull requests">
    {#if listed === false}
      {@render update()}
    {:else}
      <PullRequestsHome loading={listed === undefined} />
    {/if}
  </ModulePage>
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <TopBar><Crumb>Pull requests</Crumb></TopBar>
    {#if listed === false}
      <div class="p-4">{@render update()}</div>
    {:else}
      <PullRequestsSidebar variant="page" />
    {/if}
  </div>
{/if}
