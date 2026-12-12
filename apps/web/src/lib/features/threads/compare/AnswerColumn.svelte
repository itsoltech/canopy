<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import AnswerContent from "./AnswerContent.svelte";
  import type { Comparison } from "./comparison.svelte.ts";
  import type { Side } from "./reviews.ts";

  let {
    comparison,
    side,
    pick,
    class: className,
  }: {
    comparison: Comparison;
    side: Side;
    pick: () => void;
    class?: ClassValue;
  } = $props();

  const state = $derived(comparison.states[side]);
  const target = $derived(comparison.review[side]);
  const result = $derived(comparison.loaded(side));
  const selected = $derived(comparison.ready && comparison.review.choice === side);
  const thread = $derived(result && comparison.overview.liveThread(result.thread));
</script>

<section aria-label="Answer {side}" class={["min-h-0 min-w-0 flex-col", className]}>
  <div
    class="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-divider bg-surface px-4 py-3 sm:px-6"
  >
    <h2 class="flex min-w-0 flex-1 items-baseline gap-2 font-semibold @max-md:basis-full">
      {#if thread}
        <span class="hidden text-zinc-500 @3xl:inline dark:text-zinc-400">{side}</span>
        <TruncatedText text={thread.title || "Untitled thread"} />
      {:else}
        Answer {side}
      {/if}
    </h2>
    {#if result || state === "error"}
      <Button
        size="sm"
        variant="ghost"
        aria-label="Change answer {side}"
        onclick={pick}
        disabled={!!comparison.checking}>Change</Button
      >
    {/if}
    {#if result}
      <Button
        size="sm"
        aria-pressed={selected}
        disabled={!comparison.ready || !!comparison.checking}
        onclick={() => comparison.choose(side)}
        class="min-w-28 aria-pressed:bg-brand-500/10"
        aria-busy={comparison.checking === side || undefined}
      >
        {#if comparison.checking === side}
          <Spinner />
        {:else if selected}
          <span class="choice-check"><Icon name="check" tone="inherit" /></span>
        {/if}
        Choose {side}
      </Button>
    {/if}
  </div>
  {#key target.ref}
    <div class="min-h-0 flex-1 scroll-stable overflow-y-auto p-4 sm:p-6">
      {#if result}
        <AnswerContent answer={result.answer} reveal={(id) => void comparison.open(side, id)} />
      {:else if state === "loading"}
        <p role="status" class="flex items-center gap-2"><Spinner />Loading answer…</p>
      {:else if state === "error"}
        <Alert tone="error" title="Could not load the answer">
          {#snippet actions()}<Button size="sm" onclick={() => comparison.load(side)}>Retry</Button>{/snippet}
        </Alert>
      {:else if state === "empty" && !target.threadId}
        <Button onclick={pick}>Choose answer {side}</Button>
      {:else}
        <EmptyState
          title={state === "empty" ? "No recent completed answers" : "Answer unavailable"}
          description={state === "empty"
            ? "Choose an earlier answer or another thread."
            : "Choose another answer or try again later."}
        >
          {#snippet action()}<Button onclick={pick}>Choose answer {side}</Button>{/snippet}
        </EmptyState>
      {/if}
    </div>
  {/key}
</section>

<style>
  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="full"]) .choice-check :global(path) {
      stroke-dasharray: 24;
      animation: confirm-choice var(--duration-medium) var(--ease-smooth-out);
    }
  }

  @keyframes confirm-choice {
    from {
      stroke-dashoffset: 24;
    }
    to {
      stroke-dashoffset: 0;
    }
  }
</style>
