<script lang="ts">
  import { projectNameForTitle, usePageTitle } from "#lib/page-title.svelte.ts";
  import { untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { threadCreations, startingPath, type ThreadCreation } from "#lib/features/threads/thread-creation.svelte.ts";
  import { resumeLink } from "#lib/features/github/link-new-thread.svelte.ts";
  import ThreadStartingScene from "#lib/features/threads/components/ThreadStartingScene.svelte";

  const overview = useOverview();
  const requestId = $derived(page.params.requestId);
  let observed = $state.raw<ThreadCreation>();

  $effect(() => {
    void webDrafts.generation;

    if (!webDrafts.ready || !requestId) return;
    observed = untrack(() => threadCreations.resume(requestId));
    // A reload while the thread starts still links the pull request it was started for.
    untrack(() => resumeLink(requestId));
  });

  const job = $derived(observed?.current && observed.requestId === requestId ? observed : undefined);
  const snapshot = $derived(job?.snapshot);
  let opening = $state("");

  $effect(() => {
    const id = snapshot?.threadId;

    if (!id || !job?.current || opening === id || page.url.pathname !== startingPath(job.requestId)) return;
    untrack(() => job?.capture?.());
    opening = id;
    void goto(`/threads/${encodeURIComponent(id)}`, { replace: true }).catch(() => {});
  });

  usePageTitle(() => [projectNameForTitle(overview.projectChoice(snapshot?.projectId ?? "")), "Starting thread"]);
</script>

{#if job}{#key job}<ThreadStartingScene {job} />{/key}{/if}
