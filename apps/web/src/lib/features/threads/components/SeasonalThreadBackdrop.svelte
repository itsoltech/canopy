<script lang="ts">
  import type { ClassValue } from "svelte/elements";

  let { class: className }: { class?: ClassValue } = $props();
</script>

<div
  class={["winter-scene pointer-events-none absolute inset-0 overflow-hidden forced-colors:hidden", className]}
  aria-hidden="true"
></div>

<style>
  .winter-scene {
    background-image:
      linear-gradient(
        90deg,
        var(--theme-surface) 0%,
        color-mix(in srgb, var(--theme-surface) 90%, transparent) 40%,
        color-mix(in srgb, var(--theme-surface) 35%, transparent) 100%
      ),
      linear-gradient(0deg, var(--theme-surface), transparent 35%), url("/seasonal/winter-day.jpg");
    background-position:
      center,
      center,
      right bottom;
    background-size: cover;
    opacity: 0.82;
  }

  :global(.dark) .winter-scene {
    background-image:
      linear-gradient(
        90deg,
        var(--theme-surface) 0%,
        color-mix(in srgb, var(--theme-surface) 82%, transparent) 42%,
        color-mix(in srgb, var(--theme-surface) 44%, transparent) 100%
      ),
      linear-gradient(0deg, var(--theme-surface), transparent 35%), url("/seasonal/winter-night.jpg");
    opacity: 0.8;
  }
</style>
