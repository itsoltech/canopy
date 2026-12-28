<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import VideoControlIcon from "#lib/features/attachments/VideoControlIcon.svelte";
  import VideoSlider from "#lib/features/attachments/VideoSlider.svelte";
  import "#lib/features/attachments/video-player.css";
  import { iconButtonClasses } from "#lib/shared/ui/button.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";

  let {
    volume,
    muted,
    onmute,
    onvolume,
    class: className,
  }: {
    volume: number;
    muted: boolean;
    onmute: () => void;
    onvolume: (value: number) => void;
    class?: ClassValue;
  } = $props();

  const silent = $derived(muted || volume === 0);
  const label = $derived(silent ? "Unmute" : "Mute");
  const percent = new Intl.NumberFormat("en", { style: "percent" });
</script>

<div class={["sound flex min-w-0 items-center gap-3 pr-2 pointer-coarse:gap-4", className]}>
  <button
    type="button"
    class={iconButtonClasses("ghost", "sm")}
    aria-label={label}
    aria-keyshortcuts="M"
    onclick={onmute}
    {@attach tooltip(label, { hotkey: "M" })}
  >
    <VideoControlIcon name={silent ? "muted" : "volume"} />
    <TouchTarget />
  </button>
  <div class="min-w-0 flex-1">
    <VideoSlider
      label="Volume"
      value={silent ? 0 : volume}
      max={1}
      step={0.05}
      changed={onvolume}
      format={percent.format}
    />
  </div>
</div>

<style>
  .sound {
    --player-icon-size: var(--icon-standard);
    --player-accent: var(--color-brand-500);
    --player-track: color-mix(in srgb, currentColor 20%, transparent);
    --player-ink: var(--player-accent);
  }
  .sound :global(.video-slider) {
    height: var(--control-chrome);
  }
  .sound :global(.video-slider-thumb) {
    transform: translate(-50%, -50%) scale(0.8);
  }
  :global(html:not([data-motion="full"])) .sound :global(:is(.video-slider, .video-slider-thumb)) {
    transition: none;
  }
</style>
