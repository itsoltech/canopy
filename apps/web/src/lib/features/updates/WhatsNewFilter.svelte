<script lang="ts">
  import type { NoteEntry } from "@canopy/domain/release/notes";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { noteLooks, typeCounts, type NoteType } from "./whats-new-view.ts";

  /** Kinds of change with their counts; picking one narrows the list, All shows everything again. */
  let { entries, value = $bindable("all") }: { entries: readonly NoteEntry[]; value?: NoteType | "all" } = $props();

  const counts = $derived(typeCounts(entries));
</script>

{#if counts.length > 1}
  <div role="group" aria-label="Show changes" class="flex flex-wrap gap-1.5">
    {@render chip("all", "All", entries.length)}
    {#each counts as group (group.type)}{@render chip(group.type, group.title, group.count)}{/each}
  </div>
{/if}

{#snippet chip(kind: NoteType | "all", title: string, count: number)}
  <button
    type="button"
    aria-pressed={value === kind}
    onclick={() => (value = kind)}
    class={[
      "relative flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm/5 font-medium ring-1 focus-ring ring-inset sm:py-0.5 sm:text-xs/5",
      value === kind
        ? "bg-zinc-950 text-white ring-zinc-950 dark:bg-white dark:text-zinc-950 dark:ring-white"
        : "text-zinc-600 ring-zinc-950/10 hover:bg-hover hover:text-ink dark:text-zinc-300 dark:ring-white/10",
    ]}
  >
    {#if kind !== "all"}<Icon
        name={noteLooks[kind].icon}
        tone="inherit"
        size="sm"
        class={value === kind ? undefined : textTones[noteLooks[kind].tone]}
      />{/if}
    {title}
    <span class={["tabular-nums", value === kind ? "opacity-70" : "text-muted"]}>{count}</span>
    <TouchTarget size="sm" />
  </button>
{/snippet}
