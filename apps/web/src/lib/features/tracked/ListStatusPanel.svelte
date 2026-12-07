<script lang="ts">
  import NoticeGroupRow from "./NoticeGroupRow.svelte";
  import type { NoticeGroup, NoticeHandlers } from "./source-groups.ts";

  /**
   * What a tracked list could not read, inside the status bar's panel: a title, how fresh the list is, then one row
   * per group, most urgent first. The number of groups is bounded by their causes and each member list scrolls on
   * its own, so the panel stays short however many sources fail.
   */
  let {
    items,
    groups,
    freshness = "",
    handlers,
    retrying = false,
    ondone,
  }: {
    /** What the list holds, in the plural (`pull requests`). */
    items: string;
    groups: readonly NoticeGroup[];
    /** `Updated 2m ago`, as the status bar words it. */
    freshness?: string;
    handlers: NoticeHandlers;
    retrying?: boolean;
    ondone?: (() => void) | undefined;
  } = $props();
</script>

<div class="grid min-w-0 gap-2 p-3">
  <div class="flex min-w-0 items-baseline justify-between gap-3 text-sm/5 sm:text-xs/5">
    <h2 class="min-w-0 font-medium text-ink">Some {items} may be missing</h2>
    {#if freshness}<p class="shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400">{freshness}</p>{/if}
  </div>
  <ul role="list" class="grid min-w-0 divide-y divide-divider border-t border-divider">
    {#each groups as group (group.key)}
      <li class="min-w-0 py-2 last:pb-0"><NoticeGroupRow {group} {handlers} {retrying} {ondone} /></li>
    {/each}
  </ul>
</div>
