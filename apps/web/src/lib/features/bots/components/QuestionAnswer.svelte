<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { text, summary = false, class: className }: { text: string; summary?: boolean; class?: ClassValue } = $props();
</script>

<div class={["flex items-baseline gap-3 border-t border-divider pt-2", className]}>
  {#if !summary}<p class="shrink-0 text-sm/5 font-medium text-muted sm:text-xs/5">You</p>{/if}
  <p class="min-w-0 text-base/6 wrap-anywhere whitespace-pre-wrap text-ink select-text sm:text-sm/6">{text}</p>
</div>
