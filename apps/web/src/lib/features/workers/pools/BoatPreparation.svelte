<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { trial = false, class: className }: { trial?: boolean; class?: ClassValue } = $props();
</script>

<p class={["text-sm/5 text-pretty text-muted", className]}>
  {#if trial}
    This test can prepare a private Boat machine. Canopy keeps it stopped to create future workers.
  {/if}
  Setup and the first worker use 2 starts and share one runtime limit. Boat may charge for extra starts beyond Canopy’s estimate.
  Check your plan.
</p>
