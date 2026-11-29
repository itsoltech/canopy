<script lang="ts">
  import type { Snippet } from "svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let { title, count, children }: { title: string; count: string; children: Snippet } = $props();
</script>

<Disclosure summaryClass="px-4 py-3">
  {#snippet summary()}
    <span class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span class="font-medium text-ink">{title}</span>
      <span class="text-sm text-muted sm:text-xs">{count}</span>
    </span>
  {/snippet}
  {@render children()}
</Disclosure>
