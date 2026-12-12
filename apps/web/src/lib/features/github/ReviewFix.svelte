<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { github } from "@canopy/contracts";
  import { FixReview, type FixIndex, type FixView } from "@canopy/client-state/github-fixes";
  import { findingRevision } from "@canopy/domain/github-fixes";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { iconSwap } from "#lib/shared/ui/motion.ts";
  import FixPreview from "./FixPreview.svelte";

  let {
    index,
    thread,
    class: className,
  }: {
    index: FixIndex;
    thread: github.PullRequestReviewThread;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  const revision = $derived(findingRevision(thread));

  const review = $derived.by(() => {
    void revision;

    return new FixReview(
      index,
      untrack(() => thread),
    );
  });

  let view = $state.raw<FixView>();

  $effect(() => {
    const current = review;

    const sync = () => {
      view = current.snapshot();
    };

    const off = current.subscribe(sync);
    void current.start();
    untrack(() => current.open(open));

    return () => {
      off();
      current.stop();
    };
  });
</script>

<Disclosure
  bind:open
  onchange={(value) => review.open(value)}
  align="center"
  grid
  class={["min-w-0 border-t border-divider pt-2 text-sm/5 sm:text-xs/5", className]}
  summaryClass="min-h-8 hover:bg-zinc-500/5 pointer-coarse:min-h-11"
>
  {#snippet summary()}
    <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span class="font-medium" role="status"
        >{view?.saving
          ? "Saving…"
          : (view?.summary?.label ?? (view?.error ? "Fix unavailable" : "Checking for fixes…"))}</span
      >
      {#if view?.summary?.sha}<span class="font-mono text-muted">{view.summary.sha.slice(0, 7)}</span>{/if}
      {#if view?.saving}
        <Spinner />
      {:else if view?.summary?.confirmed}
        <span class="inline-flex text-emerald-700 dark:text-emerald-400" in:iconSwap
          ><Icon name="check" tone="inherit" /></span
        >
      {/if}
    </span>
  {/snippet}
  {#if view}<FixPreview {review} {view} class="pt-2" />{/if}
</Disclosure>
