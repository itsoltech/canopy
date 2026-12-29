<script lang="ts">
  import type { CreativeLayer, CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import ResizeHandle from "#lib/shared/ui/ResizeHandle.svelte";
  import { clampSize } from "#lib/shared/ui/resize-handle.ts";
  import { clipDrag, draggedTime, sameTiming, type ClipTiming, type TimelineDrag } from "./clip-time.ts";
  import TimelineShortcuts from "./TimelineShortcuts.svelte";
  import TimelineLayers from "./TimelineLayers.svelte";
  import TimelinePan from "./TimelinePan.svelte";
  import {
    clamp,
    frameAt,
    frameLabel,
    position,
    range,
    ruler,
    segment,
    selectLayer,
    viewport,
    waveform,
  } from "./timeline-scale.ts";

  let {
    preview,
    layers,
    layerCount,
    frame,
    selection,
    timing,
    ontime,
    onseek,
    onselect,
    class: className,
  }: {
    preview: CreativePreview;
    layers: readonly CreativeLayer[];
    layerCount: number;
    frame: number;
    selection: CreativeSelection | undefined;
    timing?: ClipTiming | undefined;
    ontime?: ((from: number, to: number) => void) | undefined;
    onseek: (frame: number) => void;
    onselect: (selection: CreativeSelection) => void;
    class?: ClassValue;
  } = $props();

  const help = $props.id();
  const numbers = new Intl.NumberFormat("en");
  let track = $state<HTMLDivElement>();
  let list = $state<TimelineLayers>();
  let width = $state(0);
  let spacing = $state(0);
  let view = $derived({ from: preview.from, to: preview.to });
  const span = $derived(view.to - view.from);
  const duration = $derived(preview.to - preview.from);
  const zoomed = $derived(span < duration);
  const playhead = $derived(position(view, frame));
  const ticks = $derived(ruler(view, preview.fps, width, spacing || width || 1));
  const mix = $derived(waveform(preview, view, width));
  const hasLayers = $derived(preview.layers === "detected" && layerCount > 0);
  let available = $state(0);
  let unit = $state(16);
  const max = $derived(Math.max(0, available - 8 * unit));
  const min = $derived(Math.min(6 * unit, max));
  const reset = $derived(clampSize(clamp(available * 0.26, 8 * unit, 14 * unit), { min, max }));
  let gutter = $derived(clampSize(devicePreferences.view.creativeLayerWidth || reset, { min, max }));

  function pan(start: number) {
    view = viewport(preview, start, span);
  }

  function zoom(factor: number, anchor = playhead >= 0 && playhead < 1 ? playhead : 0.5) {
    const size = clamp(Math.round(span * factor), 1, duration);
    view = viewport(preview, view.from + (span - size) * anchor, size);
  }

  function reveal(target: number) {
    if (target < view.from || target >= view.to) pan(target - Math.floor(span / 4));
  }

  // Follow playback on page boundaries. Panning while paused must not pull the view back.
  $effect(() => {
    const current = frame;
    untrack(() => {
      if (!drag && !keys) reveal(current);
    });
  });

  function wheel(event: WheelEvent) {
    if (!track || !width || drag) return;

    if (event.ctrlKey || event.metaKey) {
      if (!event.deltaY) return;
      const anchor = clamp((event.clientX - track.getBoundingClientRect().left) / width, 0, 1);
      zoom(event.deltaY < 0 ? 0.5 : 2, anchor);
    } else {
      const pixels = event.deltaX || (event.shiftKey ? event.deltaY : 0);

      if (!zoomed || !pixels || (!event.shiftKey && Math.abs(event.deltaY) > Math.abs(pixels))) return;
      const delta = (pixels * span) / width;
      pan(view.from + Math.sign(delta) * Math.max(1, Math.abs(delta)));
    }

    event.preventDefault();
  }

  let drag = $state.raw<TimelineDrag>();
  let adjusted = $state.raw<ClipTiming>();
  const clipTime = $derived(timing?.layer === selection?.layer ? timing : undefined);
  let draft = $state.raw<CreativeSelection>();
  let keys: { anchor: number; cursor: number } | undefined;
  const feedback = $derived(draft ?? adjusted);
  const highlight = $derived(segment(view, feedback ?? clipTime ?? selection));

  function seek(target: number) {
    keys = undefined;
    reveal(target);
    onseek(target);
  }

  function select(next: CreativeSelection) {
    reveal(next.from);
    onselect(next);
  }

  export function release() {
    keys = undefined;
  }

  export function navigate(event: KeyboardEvent) {
    if (drag && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();

      return;
    }

    if (drag || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const origin = event.shiftKey && keys ? keys.cursor : frame;
    let target: number | undefined;

    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        target = origin + 1;
        break;
      case "ArrowDown":
      case "ArrowLeft":
        target = origin - 1;
        break;
      case "PageUp":
        target = origin + Math.max(1, Math.round(preview.fps));
        break;
      case "PageDown":
        target = origin - Math.max(1, Math.round(preview.fps));
        break;
      case "Home":
        target = preview.from;
        break;
      case "End":
        target = preview.to - 1;
        break;
      case "+":
      case "=":
        zoom(0.5);
        break;
      case "-":
        zoom(2);
        break;
      case "0":
        view = preview;
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (target === undefined) return;
    const cursor = clamp(target, preview.from, preview.to - 1);

    if (!event.shiftKey) return seek(cursor);
    keys = { anchor: keys?.anchor ?? frame, cursor };
    onselect(range(keys.anchor, cursor));
    reveal(cursor);
  }

  function pointerFrame(event: PointerEvent) {
    if (!track || !width) return view.from;

    return frameAt(view, (event.clientX - track.getBoundingClientRect().left) / width);
  }

  function start(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (drag || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;

    if (!event.target.closest("[data-time]")) return;
    const index = event.target.closest<HTMLElement>("[data-clip]")?.dataset["clip"];
    const clip = index === undefined ? undefined : layers[Number(index)];
    const edge = event.target.closest<HTMLElement>("[data-trim]")?.dataset["trim"];
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    track?.focus({ preventScroll: true });
    keys = undefined;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      anchor: event.shiftKey ? frame : pointerFrame(event),
      clip,
      edit:
        !event.shiftKey && width && ontime && clipTime && clipTime.layer === clip
          ? clipDrag(clipTime, edge, span / width)
          : undefined,
    };

    if (event.shiftKey) draft = range(frame, pointerFrame(event));
  }

  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;

    const pixels = event.clientX - drag.x;

    if (!feedback && Math.abs(pixels) < 3) return;

    if (drag.edit) adjusted = draggedTime(drag.edit, pixels, preview.durationInFrames);
    else draft = range(drag.anchor, pointerFrame(event));
  }

  function cancel(event?: PointerEvent) {
    if (event && event.pointerId !== drag?.id) return;
    drag = undefined;
    adjusted = undefined;
    draft = undefined;
  }

  function finish(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    move(event);

    if (drag.edit && (adjusted || drag.edit.action !== "move")) {
      const result = adjusted;
      const original = drag.edit.start;
      cancel();

      if (result && sameTiming(original, clipTime) && !sameTiming(original, result)) ontime?.(result.from, result.to);

      return;
    }

    const next = draft ?? (drag.clip && selectLayer(preview, drag.clip));
    const target = drag.anchor;
    cancel();

    if (next) select(next);
    else seek(target);
  }

  $effect(() => {
    void preview.revision;
    cancel();
    keys = undefined;
  });
</script>

<section
  aria-label="Timeline"
  class={[
    "density-chrome flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t border-divider bg-surface text-base text-ink tabular-nums select-none [--track-height:var(--control-chrome)] sm:text-sm pointer-coarse:[--track-height:var(--control-touch)]",
    className,
  ]}
  style:--gutter="{gutter}px"
  onwheel={wheel}
>
  <div class="flex min-h-10 shrink-0 items-center gap-2 border-b border-divider px-2 pointer-coarse:min-h-12">
    {#if feedback}
      <div class="min-w-0 flex-1 truncate text-sm sm:text-xs">
        {frameLabel(feedback)}
      </div>
    {:else if zoomed}
      <TimelinePan {preview} {view} onpan={pan} class="min-w-0 flex-1" />
    {:else}
      <div class="min-w-0 flex-1 text-sm text-muted sm:text-xs">
        <TruncatedText
          text={clipTime?.move
            ? clipTime.trim
              ? "Drag the clip to move it or drag an edge to trim."
              : "Drag the clip to move it."
            : clipTime?.trim
              ? "Drag the right edge to trim."
              : "Drag to select a range."}
        />
      </div>
    {/if}
    <div class="flex shrink-0 items-center pointer-coarse:gap-4">
      {#if selection?.layer?.depth}
        <IconButton size="sm" label="Select parent layer" icon="arrow-up" onclick={() => list?.selectParent()} />
      {/if}
      <TimelineShortcuts />
      <IconButton icon="minus" size="sm" label="Zoom out" disabled={!zoomed} onclick={() => zoom(2)} />
      <IconButton icon="plus" size="sm" label="Zoom in" disabled={span <= 1} onclick={() => zoom(0.5)} />
      <IconButton
        icon="arrows-pointing-in"
        size="sm"
        label="Fit timeline"
        disabled={!zoomed}
        onclick={() => (view = preview)}
      />
    </div>
  </div>

  <div
    role="presentation"
    class="relative isolate flex min-h-0 flex-1 flex-col"
    style:cursor={drag?.edit && (drag.edit.action === "move" ? "move" : "ew-resize")}
    onpointerdown={start}
    onpointermove={move}
    onpointercancel={cancel}
    onlostpointercapture={cancel}
    onpointerup={finish}
  >
    <div
      class="flex h-(--track-height) shrink-0 scroll-stable items-center overflow-hidden border-b border-divider text-sm text-muted sm:text-xs"
      bind:clientWidth={available}
    >
      <span class="invisible absolute w-[1rem]" bind:clientWidth={unit}></span>
      <div class="w-(--gutter) shrink-0 px-2">
        <TruncatedText
          text={hasLayers ? (layerCount === 1 ? "1 layer" : `${numbers.format(layerCount)} layers`) : "Timeline"}
          hint="Detected layers in this render. Some elements appear only in the video."
        />
      </div>
      <span class="sr-only" id={help}>Use the arrow keys to move by one frame. Hold Shift to select a range.</span>
      <div
        role="slider"
        data-time
        tabindex="0"
        aria-label="Playhead"
        aria-describedby={help}
        aria-valuemin={preview.from}
        aria-valuemax={preview.to - 1}
        aria-valuenow={frame}
        aria-valuetext="Frame {numbers.format(frame)}"
        bind:this={track}
        bind:clientWidth={width}
        onkeydown={navigate}
        class="relative h-full min-w-0 flex-1 cursor-crosshair touch-pan-y overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div class="invisible absolute w-[12ch]" aria-hidden="true" bind:clientWidth={spacing}></div>
        {#each ticks as tick (tick.at)}
          <div
            class="absolute inset-y-0 flex items-center before:absolute before:bottom-0 before:h-1.5 before:w-px before:bg-muted"
            style:left="{tick.at * 100}%"
            style:max-width="{(1 - tick.at) * 100}%"
          >
            <span class="truncate px-1">{tick.text}</span>
          </div>
        {/each}
      </div>
    </div>

    {#if mix || !hasLayers}
      <div
        class={[
          "flex scroll-stable items-center overflow-hidden text-emerald-700 dark:text-emerald-400",
          hasLayers ? "h-(--track-height) shrink-0 border-b border-divider" : "flex-1",
        ]}
      >
        <div class="flex w-(--gutter) shrink-0 items-center gap-1.5 px-2">
          <Icon name={mix ? "musical-note" : "play"} tone="inherit" />
          <span class="truncate text-ink">{mix ? "Mix" : "Preview"}</span>
        </div>
        <div data-time class="flex h-full min-w-0 flex-1 cursor-crosshair touch-pan-y items-center">
          {#if mix}
            <svg
              aria-hidden="true"
              viewBox="0 0 {width} 32"
              preserveAspectRatio="none"
              class="h-4/5 w-full stroke-current"
              stroke-width="2"
            >
              <path d={mix} />
            </svg>
          {:else}
            <div class="h-3/5 w-full rounded-sm bg-sky-500/15"></div>
          {/if}
        </div>
      </div>
    {/if}

    {#if hasLayers}
      {#key preview.revision}
        <TimelineLayers
          bind:this={list}
          {preview}
          {layers}
          {layerCount}
          {view}
          selected={draft ? undefined : selection?.layer}
          timing={adjusted ?? clipTime}
          editable={!!ontime}
          onselect={select}
          class="flex-1"
        />
      {/key}
    {/if}

    {#if hasLayers && max > min}
      <div class="absolute inset-y-0 left-(--gutter) z-10 -ml-1 pointer-coarse:-ml-2">
        <span class="pointer-events-none absolute top-0 left-0 flex h-(--track-height) items-center">
          <span class="h-4 w-0.5 rounded-full bg-muted/50"></span>
        </span>
        <ResizeHandle
          label="Resize layer names"
          value={gutter}
          {min}
          {max}
          {reset}
          onresize={(size) => (gutter = size)}
          onchange={({ size, reason }) =>
            devicePreferences.setView({ creativeLayerWidth: reason === "reset" ? 0 : size })}
        />
      </div>
    {/if}
    <div class="pointer-events-none absolute inset-0 scroll-stable overflow-hidden" aria-hidden="true">
      <div class="relative ml-(--gutter) h-full before:absolute before:inset-y-0 before:w-px before:bg-divider">
        {#each ticks as tick (tick.at)}
          <div class="absolute top-(--track-height) bottom-0 w-px bg-ink/6" style:left="{tick.at * 100}%"></div>
        {/each}
        {#if highlight}
          <div
            class="absolute inset-y-0 min-w-px border-x border-accent bg-accent/12"
            style:left="min({highlight.left}%, 100% - 2px)"
            style:width="{highlight.width}%"
          ></div>
        {/if}
        {#if playhead >= 0 && playhead < 1}
          <div class="absolute inset-y-0 w-0.5 bg-accent" style:left="min({playhead * 100}%, 100% - 2px)">
            <div class="absolute top-0 left-1/2 size-2.5 -translate-x-1/2 rounded-b-md bg-accent"></div>
          </div>
        {/if}
      </div>
    </div>
  </div>
</section>
