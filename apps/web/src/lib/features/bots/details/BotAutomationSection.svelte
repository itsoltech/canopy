<script lang="ts">
  import type { Snippet } from "svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let { title, count, children }: { title: string; count: number; children: Snippet } = $props();
</script>

<Disclosure align="center" summaryClass="min-h-11 px-3 py-2 hover:bg-zinc-950/3 dark:hover:bg-white/4">
  {#snippet summary()}
    <span class="flex items-center justify-between gap-2">
      <span class="font-medium text-zinc-900 dark:text-zinc-100">{title}</span>
      <span class="text-zinc-500 tabular-nums dark:text-zinc-400">{count}</span>
    </span>
  {/snippet}
  <div class="px-3 pt-1 pb-4">{@render children()}</div>
</Disclosure>
