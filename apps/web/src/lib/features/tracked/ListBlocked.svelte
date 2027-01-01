<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import NoticeGroupRow from "./NoticeGroupRow.svelte";
  import type { NoticeGroup, NoticeHandlers } from "./source-groups.ts";

  /**
   * The body of a list that came back empty because sources need the owner: the list has no rows anyway, so the fix
   * shows where the eye is. At most the two most urgent groups show; `Show all` opens the status panel for the rest.
   */
  let {
    items,
    groups,
    handlers,
    retrying = false,
    onshowall,
    class: className,
  }: {
    /** What the list holds, in the plural (`pull requests`). */
    items: string;
    /** Every group of the list, most urgent first. */
    groups: readonly NoticeGroup[];
    handlers: NoticeHandlers;
    retrying?: boolean;
    /** Opens the status panel. */
    onshowall: () => void;
    class?: ClassValue;
  } = $props();

  const SHOWN = 2;
  const counted = $derived(groups.filter((group) => !group.quiet));
  const shown = $derived(counted.slice(0, SHOWN));
</script>

<div data-guide="list-blocked" class={["grid min-w-0 gap-2 py-2", className]}>
  <p class="text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">Canopy couldn't list any {items}.</p>
  <ul role="list" class="grid min-w-0 gap-2">
    {#each shown as group (group.key)}
      <li class="min-w-0"><NoticeGroupRow {group} {handlers} {retrying} /></li>
    {/each}
  </ul>
  {#if counted.length > SHOWN}
    <div class="flex">
      <Button variant="ghost" size="sm" onclick={onshowall}>Show all {counted.length}</Button>
    </div>
  {/if}
</div>
