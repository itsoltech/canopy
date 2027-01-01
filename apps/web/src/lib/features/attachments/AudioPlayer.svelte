<script lang="ts" module>
  let playing: HTMLAudioElement | undefined;
</script>

<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { videoClock } from "@canopy/ui/video-controls";
  import { observeActivity } from "#lib/shared/activity.ts";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import VideoControlIcon from "./VideoControlIcon.svelte";
  import VideoSlider, { previewClock } from "./VideoSlider.svelte";
  import { attachmentUrl } from "./preview.ts";
  import { readAudio, paintWave } from "./audio-visuals.ts";
  import "./video-player.css";
  import "./audio-timeline.css";

  let { file }: { file: ui.Attachment } = $props();
  const src = $derived(attachmentUrl(file));
  let media = $state<HTMLAudioElement>();
  let visible = $state(false);
  let ready = $state(false);
  let failed = $state(false);
  let paused = $state(true);
  let ended = $state(false);
  let muted = $state(false);
  let volume = $state(1);
  let time = $state(0);
  let length = $state(0);
  const duration = $derived(Number.isFinite(length) ? length : 0);
  let peaks = $state.raw<Float32Array>();
  let wave = $state<HTMLCanvasElement>();
  let highlight = $state<HTMLCanvasElement>();
  let requested = $state(false);

  function observe(node: HTMLElement) {
    return observeActivity(node, (active) => {
      visible = active;

      if (active) ready = true;
      else media?.pause();
    });
  }

  $effect(() => {
    const audio = media;

    if (!audio) return;

    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();

      if (playing === audio) playing = undefined;
    };
  });

  // Avoid downloading large attachments just because the user scrolls past them.
  const analyze = $derived(
    visible && duration > 0 && duration <= 600 && (Number(file.sizeBytes) <= 4 * 1024 * 1024 || requested),
  );

  $effect(() => {
    if (!analyze || peaks) return;
    const controller = new AbortController();

    const timer = setTimeout(() => {
      void readAudio(src, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) peaks = result.peaks;
        })
        .catch(() => {
          /* The seek bar stays usable without a decoder. */
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  $effect(() => {
    const data = peaks;
    const base = wave;
    const played = highlight;

    if (!data || !base || !played) return;

    const observer = new ResizeObserver(() => {
      paintWave(base, data, false);
      paintWave(played, data, true);
    });

    observer.observe(base);

    return () => observer.disconnect();
  });

  function toggle() {
    if (!media) return;

    if (!media.paused) {
      media.pause();

      return;
    }

    requested = true;

    if (failed) {
      failed = false;
      media.load();
    }

    if (media.ended) media.currentTime = 0;
    void media.play().catch((error) => {
      if (error.name !== "AbortError") failed = true;
    });
  }
</script>

<span class="audio-inline" role="group" aria-label={file.name} {@attach observe}>
  <audio
    bind:this={media}
    src={ready ? src : undefined}
    preload="metadata"
    bind:paused
    bind:ended
    bind:duration={length}
    bind:currentTime={time}
    bind:volume
    bind:muted
    onplay={(event) => {
      if (playing !== event.currentTarget) playing?.pause();
      playing = event.currentTarget;
    }}
    onerror={() => (failed = true)}
  ></audio>
  <button
    class="audio-toggle focus-ring"
    type="button"
    aria-label={failed ? "Retry" : paused ? (ended ? "Replay" : "Play") : "Pause"}
    onclick={toggle}
  >
    <VideoControlIcon name={failed || ended ? "replay" : paused ? "play" : "pause"} />
  </button>
  <span class="min-w-0">
    <span class="flex items-center gap-2 text-xs/5">
      <span class="min-w-0 flex-1 truncate font-medium" title={file.name}>{file.name}</span>
      <span class="whitespace-nowrap text-muted tabular-nums">{videoClock(time)} / {videoClock(duration)}</span>
    </span>
    {#if failed}
      <span role="alert" class="text-xs text-muted">Can’t play audio. Retry or download the file.</span>
    {:else}
      <span class="audio-timeline" class:has-wave={!!peaks}>
        <VideoSlider
          label="Seek"
          value={time}
          max={duration}
          step={5}
          changed={(value) => {
            if (media) media.currentTime = time = value;
          }}
          format={previewClock}
          previewTime
        >
          {#if peaks}
            <canvas aria-hidden="true" bind:this={wave}></canvas>
            <canvas aria-hidden="true" class="audio-played" bind:this={highlight}></canvas>
            <span class="audio-head" aria-hidden="true"></span>
          {:else}
            <span class="video-slider-thumb" aria-hidden="true"></span>
          {/if}
        </VideoSlider>
      </span>
    {/if}
  </span>
  <span class="audio-sound">
    <Popover label="Volume" placement="top" offset={26}>
      {#snippet trigger(props)}
        <button {...props} class="focus-ring" type="button" aria-label="Volume">
          <VideoControlIcon name={muted || !volume ? "muted" : "volume"} />
        </button>
      {/snippet}
      <span class="audio-volume">
        <span class="text-xs tabular-nums" aria-hidden="true">{Math.round((muted ? 0 : volume) * 100)}%</span>
        <VideoSlider
          label="Volume"
          vertical
          value={muted ? 0 : volume}
          max={1}
          step={0.05}
          changed={(v) => {
            volume = v;
            muted = !v;
          }}
          format={(v) => Math.round(v * 100) + "%"}
        />
        <button
          class="focus-ring"
          type="button"
          aria-label={muted || !volume ? "Unmute" : "Mute"}
          onclick={() => {
            if (!volume) {
              volume = 0.5;
              muted = false;
            } else muted = !muted;
          }}
        >
          <VideoControlIcon name={muted || !volume ? "muted" : "volume"} />
        </button>
      </span>
    </Popover>
  </span>
  <a class="focus-ring" href={attachmentUrl(file, "download")} download={file.name} aria-label="Download {file.name}"
    ><Icon name="arrow-down" /></a
  >
</span>
