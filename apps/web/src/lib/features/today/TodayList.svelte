<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { reorder } from "#lib/shared/ui/motion.ts";

  let {
    title,
    items,
    key,
    empty,
    actions,
    children,
    class: className,
  }: {
    title: string;
    items: readonly T[];
    key: (item: T) => string;
    empty: string;
    actions?: Snippet;
    children: Snippet<[T]>;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const limit = 4;
  let expanded = $state(false);
  const visible = $derived(expanded ? items : items.slice(0, limit));
</script>

<section aria-labelledby={id} class={["min-w-0", className]}>
  <div class="flex min-h-7 flex-wrap items-center justify-between gap-x-3">
    <h2 {id} class="text-base/7 font-semibold">
      {title}
      {#if items.length}
        <span class="ms-1 text-sm font-normal text-muted tabular-nums">{items.length.toLocaleString()}</span>
      {/if}
    </h2>
    {@render actions?.()}
  </div>
  {#if items.length}
    <ul role="list" id="{id}-list" class="mt-1 divide-y divide-zinc-950/5 dark:divide-white/8">
      {#each visible as item (key(item))}
        <li animate:reorder>{@render children(item)}</li>
      {/each}
    </ul>
    {#if items.length > limit}
      <Button
        variant="text"
        size="sm"
        aria-expanded={expanded}
        aria-controls="{id}-list"
        onclick={() => (expanded = !expanded)}>{expanded ? "Show fewer" : "Show all"}</Button
      >
    {/if}
  {:else}
    <p class="mt-1 text-base/6 text-pretty text-muted sm:text-sm/6">{empty}</p>
  {/if}
</section>
