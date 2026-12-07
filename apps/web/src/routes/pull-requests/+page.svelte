<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { pullRequestFeed } from "#lib/features/github/pull-request-feed.svelte.ts";
  import PullRequestFilterMenu from "#lib/features/github/PullRequestFilterMenu.svelte";
  import PullRequestResults from "#lib/features/github/PullRequestResults.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import ConnectPrompt from "#lib/features/tracked/ConnectPrompt.svelte";
  import TrackedFilters from "#lib/features/tracked/TrackedFilters.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";

  /**
   * The Pull requests view without a chosen pull request. From `lg` the sidebar lists them, so the page asks to pick
   * one (or says what the list needs); below it the sidebar sits in the drawer and the page lists them itself.
   */
  const capabilities = useGatewayCapabilities();
  const listed = $derived(capabilities ? capabilities.confirms("/pull-requests") : true);
  const feed = pullRequestFeed;
  const wide = new MediaQuery("(min-width: 64rem)");

  const unfiltered = $derived(
    feed.filters.state === "open" && !feed.filters.query.trim() && !feed.filters.projectId && !feed.filters.linked,
  );

  const needsAccount = $derived(
    feed.sources.length > 0 && feed.sources.every((source) => source.status?.state === "account_required"),
  );

  const noProjects = $derived(feed.status === "ready" && unfiltered && !feed.sources.length && !feed.rows.length);

  $effect(() => {
    if (listed) return feed.use();
  });

  usePageTitle(() => ["Pull requests"]);
</script>

{#snippet menu()}<PullRequestFilterMenu />{/snippet}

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
    {:else if listed === undefined || feed.status === "idle" || (feed.status === "loading" && !feed.rows.length)}
      <div role="status" aria-label="Loading"><Skeleton class="h-40 w-full rounded-xl" /></div>
    {:else if needsAccount}
      <ConnectPrompt
        icon="git-pull-request"
        title="Connect GitHub to see pull requests"
        description="Canopy lists the pull requests of your projects' GitHub repositories."
        href="/connectors/github"
        label="Connect GitHub"
      />
    {:else if noProjects}
      <EmptyState
        icon="git-pull-request"
        title="No projects with pull requests"
        description="A project lists pull requests when a workspace's Git origin is a GitHub repository."
      >
        {#snippet action()}<ButtonLink href="/projects">Open projects</ButtonLink>{/snippet}
      </EmptyState>
    {:else}
      <EmptyState
        icon="git-pull-request"
        title="Choose a pull request"
        description="Select one in the sidebar to see its checks, reviews and changes."
      />
    {/if}
  </ModulePage>
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <TopBar><Crumb>Pull requests</Crumb></TopBar>
    {#if listed === false}
      <div class="p-4">{@render update()}</div>
    {:else}
      <div class="shrink-0 px-2 pb-2">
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
      <div class="sidebar-scale min-h-0 flex-1 scroll-stable overflow-y-auto px-2 pb-4">
        {#if listed}<PullRequestResults />{:else}<Skeleton class="h-40 w-full rounded-xl" />{/if}
      </div>
    {/if}
  </div>
{/if}
