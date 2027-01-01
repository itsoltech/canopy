<script lang="ts">
  import SceneSlider from "./SceneSlider.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { SceneViewer, Playback } from "./types.ts";

  let { viewer, player }: { viewer: SceneViewer; player: Playback } = $props();
  const clips = $derived(viewer.info.clips.map(({ name }, index) => ({ value: String(index), label: name })));
  const duration = $derived(viewer.info.clips[player.clip]?.duration ?? 0);

  const speeds = $derived(
    [...new Set([0.25, 0.5, 1, 1.5, 2, 4, player.speed])]
      .sort((a, b) => a - b)
      .map((n) => ({ value: String(n), label: n + "×" })),
  );

  const step = 1 / 30;
  const seconds = (value: number) => value.toFixed(2) + " s";
  const seek = (time: number) => viewer.playback({ time, playing: false });
</script>

<div class="shrink-0 border-t border-divider px-3 py-2 text-sm sm:text-(length:--type-compact)">
  <div class="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 @min-[23rem]:grid-cols-[1fr_auto_1fr]">
    <Select
      inline
      class="col-span-full @min-[23rem]:col-span-1 [&>button]:max-w-full"
      title={viewer.info.clips[player.clip]?.name}
      aria-label="Animation clip"
      options={clips}
      value={String(player.clip)}
      onchange={(v) => viewer.playback({ clip: Number(v), time: 0 })}
    />
    <div class="flex items-center gap-1 pointer-coarse:gap-3">
      <IconButton
        size="sm"
        disabled={player.time <= 0}
        label="Previous frame"
        tooltipText="Back 1/30 s"
        icon="chevron-left"
        onclick={() => seek(player.time - step)}
      />
      <IconButton
        size="sm"
        variant="secondary"
        label={player.playing ? "Pause animation" : "Play animation"}
        icon={player.playing ? "pause" : "play"}
        onclick={() => viewer.playback({ playing: !player.playing })}
      />
      <IconButton
        size="sm"
        disabled={player.time >= duration}
        label="Next frame"
        tooltipText="Forward 1/30 s"
        icon="chevron-right"
        onclick={() => seek(player.time + step)}
      />
    </div>
    <div class="flex items-center gap-1 justify-self-end pointer-coarse:gap-3">
      <IconButton
        size="sm"
        label="Loop animation"
        aria-pressed={player.loop}
        class="aria-pressed:bg-brand-500/10"
        icon="repeat"
        onclick={() => viewer.playback({ loop: !player.loop })}
      />
      <Select
        inline
        aria-label="Playback speed"
        value={String(player.speed)}
        options={speeds}
        onchange={(v) => viewer.playback({ speed: Number(v) })}
      />
    </div>
  </div>
  <div class="mt-1 flex items-center gap-3 px-1 text-xs text-muted tabular-nums">
    <span class="min-w-0 flex-1">
      <SceneSlider
        label="Animation time"
        max={duration}
        value={player.time}
        {step}
        changed={seek}
        format={seconds}
        previewTime
      />
    </span>
    <span>{seconds(player.time)} / {seconds(duration)}</span>
  </div>
</div>
