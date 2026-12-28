<script lang="ts" generics="T">
  import { untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { SizeIndex } from "./virtual/size-index.ts";

  /**
   * A long list inside a page that scrolls as a whole (a settings pane): only the rows near the scroller's viewport
   * enter the DOM, in normal flow between two paddings that stand for the rows left out. Mounted rows lay the list
   * out themselves; their measured heights only choose the rows to mount and size the paddings, and `estimate`
   * sizes the rows not measured yet by `group`. The focused row stays mounted, and the next rows are already there
   * when keyboard focus scrolls it into view. `ontop` follows the item under the scroller's top edge (a pinned group
   * heading).
   *
   * A resize observer never moves the window or the paddings itself: that waits for the start of the next frame.
   * Moved inside a callback they resize the list, and with it the scroller's content, an ancestor the browser can
   * no longer notify in that pass: it reports `ResizeObserver loop completed with undelivered notifications`.
   */
  let {
    items,
    key,
    group,
    estimate,
    row,
    overscan = 480,
    activeIndex,
    ontop,
    class: className,
  }: {
    items: readonly T[];
    key: (item: T) => string;
    group: (item: T) => string;
    estimate: (group: string) => number;
    row: Snippet<[T]>;
    overscan?: number;
    /** Keep a combobox's active descendant mounted, even on jumps to Home or End. */
    activeIndex?: number | undefined;
    /** Called when another item reaches the scroller's top edge; undefined while the list's start is in view. */
    ontop?: ((item: T | undefined) => void) | undefined;
    class?: ClassValue;
  } = $props();

  // The index is plain state: `version` counts its changes, `applied` is the one the window and the paddings follow.
  const sizes = new SizeIndex((name) => estimate(name));
  let version = $state(0);
  let applied = $state(0);
  let list = $state<HTMLDivElement>();
  let top = $state(0);
  let height = $state(0);
  let focused = $state<string>();
  const rows = $derived(items.map((item) => ({ key: key(item), group: group(item) })));

  const layout = $derived.by(() => {
    void applied;
    sizes.setRows(rows);
    let [start, end] = sizes.range(top - overscan, top + Math.max(height, 1) + overscan);
    const pinned = focused === undefined ? -1 : rows.findIndex((r) => r.key === focused);

    if (pinned >= 0) [start, end] = [Math.min(start, pinned), Math.max(end, pinned + 1)];

    const active = activeIndex ?? -1;
    const first = active >= 0 && active < start ? active : start;
    const last = active >= end && active < rows.length ? active + 1 : end;

    return {
      start,
      end,
      first,
      last,
      before: sizes.offset(first),
      after: sizes.total - sizes.offset(last),
      gapAbove: sizes.offset(start) - sizes.offset(first + 1),
      gapBelow: sizes.offset(last - 1) - sizes.offset(end),
    };
  });

  const visible = $derived(items.slice(layout.start, layout.end));

  // Read only with a listener: other lists never follow the scroll position for it.
  const topItem = $derived.by(() => {
    if (!ontop || top <= 0) return undefined;
    void version;
    sizes.setRows(rows);

    return items[sizes.indexAt(top)];
  });

  $effect(() => {
    const item = topItem;

    untrack(() => ontop?.(item));
  });

  function scrollParent(node: HTMLElement): HTMLElement | undefined {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    }

    return undefined;
  }

  let scroller: HTMLElement | undefined;
  let frame = 0;

  /** Reads where the scroller's viewport sits over the list. */
  function place() {
    if (!list) return;
    const view = scroller?.getBoundingClientRect() ?? { top: 0, height: innerHeight };
    top = view.top - list.getBoundingClientRect().top;
    height = view.height;
  }

  /** What the observers saw, once a frame: the window follows the index and the list is placed again. */
  function settle() {
    frame = 0;
    applied = version;
    place();
  }

  const schedule = () => (frame ||= requestAnimationFrame(settle));

  $effect(() => {
    if (!list) return;
    scroller = scrollParent(list);
    place();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener("scroll", place, { passive: true });
    // Content above the list (an alert, a banner) moves it without a scroll.
    const observer = new ResizeObserver(schedule);

    for (const watched of [scroller, scroller?.firstElementChild]) if (watched) observer.observe(watched);

    return () => {
      target.removeEventListener("scroll", place);
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
    };
  });

  // The list's own changes need no observer: other rows or another window can move it under the scroller, and a
  // shorter list clamps the scroll. Read the placement again before the frame paints.
  $effect(() => {
    void layout;
    place();
  });

  function measure(item: T) {
    return (node: HTMLElement) => {
      // A row is sized as it mounts, before the frame paints: the rows around it keep their place.
      const mounted = node.getBoundingClientRect().height;

      if (mounted && sizes.measure(key(item), group(item), mounted)) {
        untrack(() => {
          version++;
          applied = version;
        });
      }

      // Its later changes reach the index at once, so the item at the top stays right; the window waits a frame.
      const observer = new ResizeObserver(([entry]) => {
        const size = entry?.borderBoxSize[0]?.blockSize;

        if (!size || !sizes.measure(key(item), group(item), size)) return;
        version++;
        schedule();
      });

      observer.observe(node);

      return () => observer.disconnect();
    };
  }

  const rowKey = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>("[data-row-key]")?.dataset["rowKey"] : undefined;
</script>

<div
  bind:this={list}
  class={["isolate flow-root", className]}
  style:padding-block="{layout.before}px {layout.after}px"
  onfocusin={(event) => (focused = rowKey(event.target))}
  onfocusout={(event) => {
    if (!(event.relatedTarget instanceof Node && list?.contains(event.relatedTarget))) focused = undefined;
  }}
>
  {#if layout.first < layout.start}
    {@const item = items[layout.first]!}
    <div data-row-key={key(item)} {@attach measure(item)}>{@render row(item)}</div>
    <div style:height="{layout.gapAbove}px"></div>
  {/if}
  {#each visible as item (key(item))}
    <div data-row-key={key(item)} {@attach measure(item)}>{@render row(item)}</div>
  {/each}
  {#if layout.last > layout.end}
    {@const item = items[layout.last - 1]!}
    <div style:height="{layout.gapBelow}px"></div>
    <div data-row-key={key(item)} {@attach measure(item)}>{@render row(item)}</div>
  {/if}
</div>
