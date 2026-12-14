<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { label, class: className }: { label: string; class?: ClassValue } = $props();
</script>

{#if label}
  <p class={["min-w-0 text-sm/5 wrap-anywhere text-muted select-text", className]}>
    Docker host · <bdi class="font-medium text-ink">{label}</bdi>
  </p>
{/if}
