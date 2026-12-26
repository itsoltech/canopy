<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import {
    todayListLimit,
    todaySections,
    todayToggleLabel,
    type TodaySection,
  } from "@canopy/client-state/discovery/today-sections";
  import Button from "#lib/shared/ui/Button.svelte";
  import { reorder } from "#lib/shared/ui/motion.ts";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import TodayCard from "./TodayCard.svelte";

  let {
    section,
    items,
    key,
    empty,
    actions,
    children,
    class: className,
  }: {
    section: TodaySection;
    items: readonly T[];
    key: (item: T) => string;
    empty: string;
    actions?: Snippet;
    children: Snippet<[T, Tone]>;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  let expanded = $state(false);
  const visible = $derived(expanded ? items : items.slice(0, todayListLimit));
</script>

<TodayCard {section} count={items.length} {actions} class={className}>
  {#if items.length}
    <ul role="list" {id}>
      {#each visible as item (key(item))}
        <li class="border-t border-zinc-950/8 dark:border-white/10" animate:reorder>
          {@render children(item, todaySections[section].tone)}
        </li>
      {/each}
    </ul>
    {#if items.length > todayListLimit}
      <div
        class="flex min-h-10 items-center justify-center border-t border-zinc-950/8 dark:border-white/10 pointer-coarse:min-h-12"
      >
        <Button
          variant="ghost"
          size="sm"
          icon={expanded ? "arrow-up" : "chevron-down"}
          aria-label={todayToggleLabel(section, items.length, expanded)}
          aria-expanded={expanded}
          aria-controls={id}
          onclick={() => (expanded = !expanded)}>{expanded ? "Show fewer" : "Show all"}</Button
        >
      </div>
    {/if}
  {:else}
    <p class="pb-3 text-base/6 text-pretty text-muted sm:text-sm/5">{empty}</p>
  {/if}
</TodayCard>
