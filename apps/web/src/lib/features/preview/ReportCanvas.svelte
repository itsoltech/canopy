<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import {
    paintReport,
    reportMark,
    reportPoint,
    type ReportMark,
    type ReportPoint,
    type ReportTool,
  } from "./report-image.ts";

  let {
    source,
    marks = $bindable([]),
    drawing = $bindable(false),
    tool,
    disabled,
    onerror,
    class: className,
  }: {
    source: HTMLCanvasElement;
    marks?: ReportMark[];
    drawing?: boolean;
    tool: ReportTool;
    disabled: boolean;
    onerror: () => void;
    class?: ClassValue;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let start = $state<ReportPoint>();
  let end = $state<ReportPoint>();
  let pointer = $state<number>();
  const help = $props.id();

  function reset() {
    start = end = pointer = undefined;
    drawing = false;
  }

  function commit(point?: ReportPoint) {
    const mark = start && point && reportMark(tool, start, point);

    if (mark) marks = [...marks, mark];
    reset();
  }

  function begin(event: PointerEvent) {
    if (!canvas || disabled || pointer !== undefined || event.button !== 0 || !event.isPrimary) return;
    const point = reportPoint(canvas, event);

    if (!point) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    start = end = point;
    drawing = true;
  }

  function move(event: PointerEvent) {
    if (canvas && event.pointerId === pointer) end = reportPoint(canvas, event);
  }

  function finish(event: PointerEvent) {
    if (canvas && event.pointerId === pointer) commit(reportPoint(canvas, event));
  }

  function cancel(event: PointerEvent) {
    if (event.pointerId === pointer) reset();
  }

  function keydown(event: KeyboardEvent) {
    if (disabled || pointer !== undefined) return;
    const key = event.key;

    if (key === "Escape" && start) {
      event.preventDefault();
      event.stopPropagation();
      reset();

      return;
    }

    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", " "].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    const point = end ?? { x: Math.floor(source.width / 2), y: Math.floor(source.height / 2) };

    if (key === "Enter" || key === " ") {
      if (event.repeat) return;

      if (start) commit(point);
      else {
        start = end = point;
        drawing = true;
      }

      return;
    }

    const step = event.shiftKey ? 10 : 1;
    const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
    const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
    end = {
      x: Math.max(0, Math.min(source.width, point.x + dx)),
      y: Math.max(0, Math.min(source.height, point.y + dy)),
    };
  }

  $effect(() => {
    if (!canvas) return;
    const draft = start && end && reportMark(tool, start, end);

    try {
      paintReport(canvas, source, draft ? [...marks, draft] : marks);
    } catch {
      onerror();
    }
  });
</script>

<svelte:window onblur={reset} />
<div class={["[container-type:size] relative grid place-items-center", className]}>
  <div
    class="relative max-h-full max-w-full"
    style:aspect-ratio={source.width / source.height}
    style:width={`min(100%, ${source.width}px, ${(100 * source.width) / source.height}cqh)`}
  >
    <canvas
      bind:this={canvas}
      width={source.width}
      height={source.height}
      class="block size-full cursor-crosshair touch-none bg-white focus-ring select-none dark:bg-zinc-900"
      role="button"
      aria-label={tool === "highlight" ? "Highlight a problem" : "Redact private details"}
      aria-describedby={help}
      tabindex={disabled ? -1 : 0}
      onkeydown={keydown}
      onblur={reset}
      onpointerdown={begin}
      onpointermove={move}
      onpointerup={finish}
      onpointercancel={cancel}
      onlostpointercapture={cancel}
      oncontextmenu={(event) => event.preventDefault()}
    ></canvas>
    {#if end && pointer === undefined}
      <div
        class="pointer-events-none absolute size-3 -translate-1/2 rounded-full border-2 border-white ring-2 ring-black"
        style:left={`${(100 * end.x) / source.width}%`}
        style:top={`${(100 * end.y) / source.height}%`}
      ></div>
      <span class="sr-only" role="status">Column {end.x}, row {end.y}</span>
    {/if}
  </div>
  <span class="sr-only" id={help}
    >Use arrow keys to move. Hold Shift to move 10 pixels. Press Enter at each corner.</span
  >
</div>
