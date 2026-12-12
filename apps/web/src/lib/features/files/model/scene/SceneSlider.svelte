<script lang="ts">
  import type { ComponentProps } from "svelte";
  import VideoSlider from "#lib/features/attachments/VideoSlider.svelte";
  import "#lib/features/attachments/video-player.css";

  let props: ComponentProps<typeof VideoSlider> = $props();
</script>

<span class="scene-slider block"><VideoSlider {...props} /></span>

<style>
  .scene-slider {
    --player-accent: var(--color-brand-500);
    --player-track: color-mix(in srgb, currentColor 20%, transparent);
    --player-ink: var(--color-brand-500);
  }
  .scene-slider :global(.video-slider-thumb) {
    transform: translate(-50%, -50%) scale(0.8);
  }
  .scene-slider :global(.video-slider-preview) {
    color: white;
  }
</style>
