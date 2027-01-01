<script lang="ts">
  import type { Provider, ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { goalStats } from "@canopy/client-state/goal-display";
  import { formatDateTime } from "#lib/shared/format.ts";

  /** Inline in the open header, below the objective when space is tight. */
  let {
    goal,
    provider,
    children,
    class: className,
  }: { goal: ui.Goal; provider: Provider; children?: Snippet; class?: ClassValue } = $props();

  const { author, iterations, tokens, share } = $derived(goalStats(goal, provider));
</script>

<span
  class={[
    "flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-(length:--type-compact)/5 whitespace-nowrap text-zinc-600 tabular-nums sm:text-xs/5 dark:text-zinc-400",
    className,
  ]}
>
  <span class="grow" title={formatDateTime(goal.createdAt)}>
    {author}
  </span>
  {#if iterations}
    <span>{iterations}</span>
  {/if}
  {#if tokens}
    <span class="relative">
      {tokens}
      {#if share !== undefined}
        <span
          class="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden rounded-full bg-zinc-950/10 dark:bg-white/10"
          role="meter"
          aria-label="Token budget used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
        >
          <span
            class={["block h-full w-(--share)", share >= 1 ? "bg-amber-500" : "bg-sky-500"]}
            style:--share="{Math.round(share * 100)}%"
          ></span>
        </span>
      {/if}
    </span>
  {/if}
  {@render children?.()}
</span>
