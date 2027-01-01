<script lang="ts">
  import type { CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
  import { videoClock } from "@canopy/ui/video-controls";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { observeActivity } from "#lib/shared/activity.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import PlayerVolume from "./PlayerVolume.svelte";
  import type { TransportKey } from "./creative-shortcuts.ts";
  import { forwardRate, reversePlayback, shuttleRate } from "./player-shuttle.ts";
  import { clamp } from "./timeline-scale.ts";

  let {
    src,
    preview,
    frame,
    selection,
    onframe,
    onerror,
    class: className,
  }: {
    src: string;
    preview: CreativePreview;
    frame: number;
    selection: CreativeSelection | undefined;
    onframe: (frame: number) => void;
    onerror: (message: string) => void;
    class?: ClassValue;
  } = $props();

  type Video = HTMLVideoElement & {
    webkitEnterFullscreen?: () => void;
    webkitDisplayingFullscreen?: boolean;
  };

  let player = $state<HTMLDivElement>();
  let video = $state<Video>();
  let rate = $state(0);
  let ready = $state(false);
  let waiting = $state(false);
  let fullscreen = $state(false);
  let muted = $state(false);
  let volume = $state(1);
  let loop = $state(false);

  const canFullscreen = $derived(video && (document.fullscreenEnabled || !!video.webkitEnterFullscreen));
  const loopStart = $derived(Math.max(preview.from, selection?.from ?? preview.from));
  const loopEnd = $derived(Math.min(preview.to, selection?.to ?? preview.to));
  const canLoop = $derived(!!selection && loopStart < loopEnd);
  const playing = $derived(rate !== 0);
  const playLabel = $derived(playing ? "Pause" : "Play");
  const frameNumber = new Intl.NumberFormat("en");
  const frameWidth = $derived(frameNumber.format(preview.to - 1).length);
  const second = $derived(Math.floor(frame / preview.fps));
  const clockWidth = $derived(clock((preview.to - 1) / preview.fps).length);
  const fps = $derived(preview.fps.toLocaleString("en", { maximumSignificantDigits: 6 }));

  function clock(seconds: number) {
    const hours = Math.floor(seconds / 3600);

    return `${String(hours).padStart(2, "0")}:${videoClock(seconds % 3600).padStart(5, "0")}`;
  }

  $effect(() => {
    if (!canLoop) loop = false;
  });

  // Keep the user's playback intent through a source change. Only read the parent's
  // frame when metadata arrives, never seek the movie in response to its own clock.
  $effect(() => {
    if (!video) return;
    ready = false;
    waiting = false;
    video.src = src;
  });

  $effect(() => {
    const node = video;

    if (!node) return;

    const stop = observeActivity(node, (visible) => {
      if (!visible && !node.webkitDisplayingFullscreen) pause();
    });

    return () => {
      stop();
      node.pause();
      node.removeAttribute("src");
      node.load();
    };
  });

  function move(target: number) {
    const next = clamp(target, preview.from, preview.to - 1);
    const local = next - preview.from;

    // Land just inside the frame so timestamp rounding cannot show the previous one.
    if (video && ready) video.currentTime = local ? (local + 0.01) / preview.fps : 0;

    if (next !== frame) onframe(next);
  }

  function pause() {
    rate = 0;
    video?.pause();
  }

  export function seek(frame: number): void {
    pause();
    move(frame);
  }

  export function retry() {
    if (!video?.error) return;
    pause();
    ready = false;
    waiting = false;
    video.load();
  }

  function failed() {
    pause();
    onerror("Canopy could not play this video. Check the video file and reopen the preview.");
  }

  function play(speed = 1) {
    const node = video;

    if (!node || node.error || document.hidden) return;

    if (loop && (frame < loopStart || frame >= loopEnd || node.ended)) move(loopStart);
    else if (node.ended) move(preview.from);
    rate = forwardRate(node, speed);

    if (!node.paused) return;

    const source = src;
    void node.play().catch((error) => {
      if (
        node !== video ||
        source !== src ||
        rate <= 0 ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        return;

      // The media error event reports file failures. A blocked A/B resume only needs a new gesture.
      if (node.error || (error instanceof DOMException && error.name === "NotAllowedError")) pause();
      else failed();
    });
  }

  function loaded() {
    ready = true;
    move(frame);

    if (rate > 0) play(rate);
  }

  function ended() {
    if (!ready || !video?.ended || rate <= 0) return;

    if (loop) return play(rate);
    rate = 0;

    if (frame !== preview.to - 1) onframe(preview.to - 1);
  }

  function syncFrame(node: Video) {
    if (!ready || rate < 0 || node.seeking) return;
    const current = preview.from + Math.floor(node.currentTime * preview.fps);
    const next = Math.min(current, preview.to - 1);

    if (playing && loop && (current < loopStart || current >= loopEnd)) move(loopStart);
    else if (next !== frame) onframe(next);
  }

  // timeupdate can be several frames late. Sample the media clock while running,
  // including the exclusive loop edge, and publish at most once per display frame.
  $effect(() => {
    const node = video;

    if (!node || !ready || !playing) return;

    if (rate < 0)
      return reversePlayback(node, {
        frame: untrack(() => frame),
        framesPerSecond: -rate * preview.fps,
        range: loop ? { from: loopStart, to: loopEnd } : preview,
        loop,
        move,
        pause,
      });

    if (waiting) return;
    let request: number;

    const tick = () => {
      if (!node.paused) syncFrame(node);
      request = requestAnimationFrame(tick);
    };

    request = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(request);
  });

  function toggle() {
    if (playing) pause();
    else play();
  }

  function setVolume(value: number) {
    volume = value;
    muted = value === 0;
  }

  function toggleMute() {
    if (!volume) setVolume(0.5);
    else muted = !muted;
  }

  function toggleFullscreen() {
    if (!player || !video) return;

    if (document.fullscreenElement === player) void document.exitFullscreen().catch(() => {});
    else if (document.fullscreenEnabled) void player.requestFullscreen().catch(() => {});
    else if (ready) video.webkitEnterFullscreen?.();
  }

  function fullscreenChanged() {
    if (!player) return;
    const active = document.fullscreenElement === player;

    if (active === fullscreen) return;
    fullscreen = active;

    // Fullscreen removes focus from the timeline. Keep keyboard events inside
    // this studio while the rest of the page is inert and when returning.
    if (active || document.activeElement === document.body) player.focus({ preventScroll: true });
  }

  export function transport(key: TransportKey) {
    switch (key) {
      case "Space":
        toggle();
        break;
      case "J":
        if (!video || video.error || document.hidden) return;
        video.pause();
        waiting = false;
        rate = shuttleRate(rate, -1);
        break;
      case "K":
        pause();
        break;
      case "L":
        play(shuttleRate(rate, 1));
        break;
      case "Shift+L":
        if (canLoop) loop = !loop;
        break;
      case "M":
        toggleMute();
        break;
      case "F":
        if (canFullscreen) toggleFullscreen();
        break;
    }
  }
</script>

<svelte:document onfullscreenchange={fullscreenChanged} />

<div
  bind:this={player}
  tabindex="-1"
  role="group"
  aria-label="Video preview"
  class={["density-chrome @container flex min-h-44 min-w-0 flex-1 flex-col bg-surface focus:outline-none", className]}
>
  <div class="relative min-h-0 flex-1 bg-zinc-950">
    <!-- svelte-ignore a11y_media_has_caption -- the composition supplies a rendered video without a separate caption file -->
    <video
      bind:this={video}
      bind:muted
      bind:volume
      preload="metadata"
      playsinline
      class="absolute inset-0 size-full object-contain"
      onloadedmetadata={loaded}
      onplay={(event) => {
        if (!event.currentTarget.paused) rate = event.currentTarget.playbackRate;
      }}
      onplaying={() => (waiting = false)}
      onwaiting={() => (waiting = true)}
      onpause={(event) => {
        const node = event.currentTarget;
        if (!ready || rate < 0 || !node.paused || node.ended) return;
        rate = 0;
        syncFrame(node);
      }}
      onseeked={() => {
        if (video?.webkitDisplayingFullscreen) syncFrame(video);
      }}
      onended={ended}
      onerror={failed}
    ></video>
    <button
      type="button"
      tabindex="-1"
      aria-label={playLabel}
      class="absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-400"
      onclick={toggle}
    >
      {#if (rate > 0 && waiting) || (playing && !ready)}
        <span class="grid size-10 place-items-center rounded-full bg-black/60 text-white" role="status">
          <Spinner /><span class="sr-only">Loading video…</span>
        </span>
      {/if}
    </button>
  </div>
  <div
    class="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-2 py-1 @min-[34rem]:grid-cols-[auto_minmax(0,1fr)_auto_auto] pointer-coarse:gap-x-4 pointer-coarse:gap-y-3 pointer-coarse:py-2"
  >
    <div class="row-start-2 flex items-center gap-1 @min-[34rem]:row-start-1 pointer-coarse:gap-4">
      <IconButton
        size="sm"
        label="Show previous frame"
        icon="chevron-left"
        disabled={frame <= preview.from}
        aria-keyshortcuts="ArrowLeft"
        tooltipOptions={{ hotkey: "ArrowLeft" }}
        onclick={() => seek(frame - 1)}
      />
      <IconButton
        size="sm"
        variant="secondary"
        label={playLabel}
        icon={playing ? "pause" : "play"}
        aria-keyshortcuts={playing ? "Space K" : "Space"}
        tooltipOptions={{ hotkey: "Space" }}
        onclick={toggle}
      />
      <IconButton
        size="sm"
        label="Show next frame"
        icon="chevron-right"
        disabled={frame >= preview.to - 1}
        aria-keyshortcuts="ArrowRight"
        tooltipOptions={{ hotkey: "ArrowRight" }}
        onclick={() => seek(frame + 1)}
      />
      <IconButton
        size="sm"
        icon="repeat"
        label="Loop selection"
        disabled={!canLoop}
        aria-pressed={loop}
        aria-keyshortcuts="Shift+L"
        class="aria-pressed:bg-brand-500/10 aria-pressed:inset-ring aria-pressed:inset-ring-brand-500/40"
        tooltipOptions={{ hotkey: "Shift+L" }}
        onclick={() => (loop = !loop)}
      />
    </div>
    <div
      class="col-span-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 ps-1 text-sm text-muted tabular-nums sm:text-xs @min-[34rem]:col-span-1 @min-[34rem]:justify-center @min-[42rem]:gap-x-3"
    >
      <span class="font-mono text-ink" style:min-width="{clockWidth}ch">{clock(second)}</span>
      <span class="hidden font-mono @min-[42rem]:inline">/ {clock(Math.ceil(preview.to / preview.fps))}</span>
      <div class="flex gap-1">
        Frame <span class="text-right font-mono" style:min-width="{frameWidth}ch">{frameNumber.format(frame)}</span>
      </div>
      <div class="flex items-center gap-1 whitespace-nowrap">
        {fps} fps
        <span class="w-[3ch] shrink-0 text-right font-mono text-ink" role="status" aria-label="Playback speed">
          {rate < 0 ? "−" : ""}{Math.abs(rate) || 1}×
        </span>
      </div>
    </div>
    <PlayerVolume
      class="col-span-2 row-start-2 w-32 max-w-full justify-self-end @min-[34rem]:col-span-1 @min-[34rem]:row-start-1"
      {volume}
      {muted}
      onmute={toggleMute}
      onvolume={setVolume}
    />
    {#if canFullscreen}
      <IconButton
        class="row-start-1"
        size="sm"
        label={fullscreen ? "Exit full screen" : "Enter full screen"}
        icon={fullscreen ? "arrows-pointing-in" : "arrows-pointing-out"}
        aria-keyshortcuts="F"
        tooltipOptions={{ hotkey: "F" }}
        onclick={toggleFullscreen}
      />
    {/if}
  </div>
</div>
