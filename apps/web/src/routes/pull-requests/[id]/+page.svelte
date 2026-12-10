<script lang="ts">
  import type { github } from "@canopy/contracts";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import PullRequestPageBar from "#lib/features/github/PullRequestPageBar.svelte";
  import PullRequestPanel from "#lib/features/github/PullRequestPanel.svelte";
  import { pullRequestHref } from "#lib/features/github/presentation.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";

  const settings = useSettings();
  const threadsOn = $derived(!settings.loaded || settings.moduleEnabled("threads"));

  // An old link into a thread's panel opens the pull request on its own while the Threads module is off.
  const thread = $derived(settings.loaded && threadsOn ? page.url.searchParams.get("thread") : null);
  const id = $derived(page.params.id ?? "");
  let snapshot = $state<github.PullRequestSnapshot>();
  const ref = $derived(snapshot?.summary?.ref);

  $effect(() => {
    if (thread && page.params.id) void goto(pullRequestHref(thread, page.params.id), { replaceState: true });
  });

  usePageTitle(() => [ref ? `${ref.repositoryName} #${ref.number}` : "Pull request"]);
</script>

<!-- The title bar gives narrow screens their menu button and macOS its window title strip. -->
{#if settings.loaded && !thread}
  <div class="flex h-full min-h-0 flex-col">
    <PullRequestPageBar {id} {snapshot} />
    <div class="min-h-0 flex-1">
      <PullRequestPanel
        {id}
        bind:snapshot
        writesOff={threadsOn ? undefined : "Turn on Threads to comment, review or merge here."}
      />
    </div>
  </div>
{/if}
