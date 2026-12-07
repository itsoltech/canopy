<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import PullRequestPanel from "#lib/features/github/PullRequestPanel.svelte";
  import { pullRequestHref } from "#lib/features/github/presentation.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";

  const thread = $derived(page.url.searchParams.get("thread"));

  $effect(() => {
    if (thread && page.params.id) void goto(pullRequestHref(thread, page.params.id), { replaceState: true });
  });

  usePageTitle(() => ["Pull request"]);
</script>

<!-- The title bar gives narrow screens their menu button and macOS its window title strip. -->
{#if !thread}
  <div class="flex h-full min-h-0 flex-col">
    <TopBar>
      <Crumb href="/pull-requests">Pull requests</Crumb>
      <Crumb>Pull request</Crumb>
    </TopBar>
    <div class="min-h-0 flex-1"><PullRequestPanel id={page.params.id ?? ""} /></div>
  </div>
{/if}
