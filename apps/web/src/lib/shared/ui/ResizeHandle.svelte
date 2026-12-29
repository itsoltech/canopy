<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { clampSize, keySize, type ResizeChange } from "./resize-handle.ts";

  /**
   * Resize handle on the edge of a panel (WAI-ARIA window splitter): a thin hit area (wider under a
   * finger) with a line that shows on hover, focus and while dragging. A drag follows the pointer (mouse,
   * pen, touch; pointer capture, one update per frame); arrows step (Shift further), Home / End jump to
   * `min` / `max`, Enter or a double-click go back to `reset`, Escape cancels a drag. The handle sizes
   * nothing itself: `onresize` reports the size live while dragging, `onchange` once a change is done
   * (save it there). Place it in a `relative` box on the panel's edge.
   *
   *   <ResizeHandle label="Resize sidebar" value={width} min={220} max={560} reset={288} onresize={…} onchange={…} />
   */
  let {
    value,
    min,
    max,
    reset,
    label,
    grows = "right",
    collapsible = false,
    controls,
    dragging = $bindable(false),
    onresize,
    onchange,
    class: className,
  }: {
    /** The panel's size now, px. */
    value: number;
    min: number;
    max: number;
    reset: number;
    label: string;
    /** The direction a drag makes the panel larger: "right" for a left panel, "up" for a bottom panel. */
    grows?: "right" | "left" | "up";
    /** Dragging past half the minimum collapses the panel. */
    collapsible?: boolean;
    /** Id of the panel. */
    controls?: string | undefined;
    dragging?: boolean;
    onresize?: ((size: number, collapsed: boolean) => void) | undefined;
    onchange?: ((change: ResizeChange) => void) | undefined;
    class?: ClassValue;
  } = $props();

  const horizontal = $derived(grows === "up");
  const coordinate = (event: PointerEvent) => (horizontal ? event.clientY : event.clientX);

  let drag:
    | { id: number; start: number; size: number; last: number; collapsed: boolean; handle: HTMLElement }
    | undefined;

  let frame = 0;
  const range = $derived({ min, max, reset });

  interface Size {
    size: number;
    collapsed: boolean;
  }

  function sizeAt(position: number): Size {
    if (!drag) return { size: value, collapsed: false };
    const raw = drag.size + (grows === "right" ? position - drag.start : drag.start - position);

    if (collapsible && raw < min / 2) return { size: drag.size, collapsed: true };

    return { size: clampSize(raw, range), collapsed: false };
  }

  function follow(position: number) {
    if (!drag) return;
    const next = sizeAt(position);
    drag.last = next.size;
    drag.collapsed = next.collapsed;
    drag.handle.setAttribute("aria-valuenow", String(next.size));
    drag.handle.setAttribute("aria-valuetext", `${next.size} pixels`);
    onresize?.(next.size, next.collapsed);
  }

  function end(commit: boolean, position?: number) {
    if (!drag) return;
    cancelAnimationFrame(frame);
    frame = 0;

    if (commit && position !== undefined) follow(position);
    const { size, last, collapsed, handle } = drag;
    drag = undefined;
    dragging = false;
    delete document.documentElement.dataset["resizing"];

    if (!commit) {
      handle.setAttribute("aria-valuenow", String(size));
      handle.setAttribute("aria-valuetext", `${size} pixels`);
      onresize?.(size, false);
    } else if (last !== size || collapsed) onchange?.({ size: last, collapsed, reason: "drag" });
  }

  function onpointerdown(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button !== 0 || event.detail > 1) return;
    event.preventDefault(); // no text selection, no focus jump
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      start: coordinate(event),
      size: value,
      last: value,
      collapsed: false,
      handle: event.currentTarget,
    };
    dragging = true;
    // Keeps the cursor and stops text selection anywhere on the page while dragging (layout.css).
    document.documentElement.dataset["resizing"] = horizontal ? "y" : "x";
  }

  function onpointermove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    const position = coordinate(event);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      follow(position);
    });
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && drag) {
      event.preventDefault();
      end(false);

      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (horizontal && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
    const next = keySize(event.key, event.shiftKey, value, range, grows === "right" ? "ArrowRight" : "ArrowLeft");

    if (next === undefined) return;
    event.preventDefault();

    if (next === "reset") onchange?.({ size: reset, collapsed: false, reason: "reset" });
    else if (next !== value) onchange?.({ size: next, collapsed: false, reason: "key" });
  }

  $effect(() => () => end(false));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  aria-orientation={horizontal ? "horizontal" : "vertical"}
  aria-label={label}
  aria-controls={controls}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuetext="{value} pixels"
  tabindex="0"
  data-dragging={dragging || undefined}
  class={[
    "group absolute touch-none select-none focus:outline-none",
    horizontal
      ? "inset-x-0 -top-1.5 h-3 cursor-row-resize pointer-coarse:-top-2 pointer-coarse:h-4"
      : "inset-y-0 w-2 cursor-col-resize pointer-coarse:w-4",
    !horizontal && (grows === "right" ? "-right-1 pointer-coarse:-right-2" : "-left-1 pointer-coarse:-left-2"),
    className,
  ]}
  {onpointerdown}
  {onpointermove}
  onpointerup={(event) => event.pointerId === drag?.id && end(true, coordinate(event))}
  onpointercancel={(event) => event.pointerId === drag?.id && end(true)}
  onlostpointercapture={(event) => event.pointerId === drag?.id && end(true)}
  ondblclick={() => onchange?.({ size: reset, collapsed: false, reason: "reset" })}
  {onkeydown}
>
  <span
    class={[
      "pointer-events-none absolute group-hover:bg-zinc-950/15 group-focus-visible:bg-brand-500 group-data-dragging:bg-brand-500 dark:group-hover:bg-white/20",
      horizontal ? "inset-x-0 top-1/2 h-0.5 -translate-y-1/2" : "inset-y-0 left-1/2 w-0.5 -translate-x-1/2",
    ]}
  ></span>
  {#if horizontal}
    <span
      class="pointer-events-none absolute inset-0 m-auto h-1 w-12 rounded-full bg-muted/50 group-hover:bg-accent group-focus-visible:bg-accent group-data-dragging:bg-accent"
    ></span>
  {/if}
</div>
