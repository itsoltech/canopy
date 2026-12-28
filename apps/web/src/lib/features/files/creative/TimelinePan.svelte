<script lang="ts">
  import type { CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
  import type { ClassValue } from "svelte/elements";
  import { clamp } from "./timeline-scale.ts";

  let {
    preview,
    view,
    onpan,
    class: className,
  }: {
    preview: CreativePreview;
    view: CreativeSelection;
    onpan: (from: number) => void;
    class?: ClassValue;
  } = $props();

  let width = $state(0);
  let grab = 0;
  const span = $derived(view.to - view.from);
  const duration = $derived(preview.to - preview.from);
  const travel = $derived(duration - span);
  const thumb = $derived(Math.max(Math.min(24, width / 2), (width * span) / duration));
  const left = $derived(((view.from - preview.from) / travel) * (width - thumb));

  function pointer(event: PointerEvent & { currentTarget: HTMLElement }) {
    const track = event.currentTarget;
    const x = event.clientX - track.getBoundingClientRect().left;

    if (event.type === "pointerdown") {
      if (event.button !== 0 || !event.isPrimary) return;
      track.setPointerCapture(event.pointerId);
      grab = x >= left && x <= left + thumb ? x - left : thumb / 2;
    }

    if (!track.hasPointerCapture(event.pointerId) || width <= thumb) return;
    onpan(preview.from + travel * clamp((x - grab) / (width - thumb), 0, 1));
  }

  function keydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const step = Math.max(1, Math.round(span / 10));

    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        onpan(view.from - step);
        break;
      case "ArrowRight":
      case "ArrowUp":
        onpan(view.from + step);
        break;
      case "PageDown":
        onpan(view.from - span);
        break;
      case "PageUp":
        onpan(view.to);
        break;
      case "Home":
        onpan(preview.from);
        break;
      case "End":
        onpan(preview.to - span);
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div
  role="slider"
  tabindex="0"
  aria-label="Scroll timeline"
  aria-valuenow={view.from}
  aria-valuemin={preview.from}
  aria-valuemax={preview.to - span}
  aria-valuetext="Frame {view.from.toLocaleString('en')}"
  bind:clientWidth={width}
  class={[
    "group relative flex h-8 cursor-grab touch-none items-center rounded-sm outline-none active:cursor-grabbing",
    className,
  ]}
  onpointerdown={pointer}
  onpointermove={pointer}
  onkeydown={keydown}
>
  <div class="w-full rounded-full bg-ink/8">
    <div
      class="h-2 rounded-full bg-muted/60 group-hover:bg-muted group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent group-active:bg-accent"
      style:width="{thumb}px"
      style:transform="translateX({left}px)"
    ></div>
  </div>
</div>
