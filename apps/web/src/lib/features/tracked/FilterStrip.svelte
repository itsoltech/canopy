<script lang="ts" generics="Filters extends object">
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { pop, reorder, rise } from "#lib/shared/ui/motion.ts";
  import {
    clearFilters,
    countActive,
    pressQuick,
    quickPressed,
    removableFilters,
    type ActiveFilter,
    type FilterModel,
  } from "./filter-model.ts";
  import FilterChip from "./FilterChip.svelte";

  /**
   * The row of filter chips under a list's search: one line of a fixed height that scrolls sideways and never
   * wraps. Quick chips come first; after a divider, one removable chip for each other filter that is on. An edge
   * that hides chips fades. `Clear filters` sits in its own slot at the end, reserved while empty, so chips and
   * the slot never move anything when they appear.
   */
  let {
    model,
    filters,
    onchange,
    onempty,
    class: className,
  }: {
    model: FilterModel<Filters>;
    filters: Filters;
    onchange: (next: Partial<Filters>) => void;
    /** The last removable chip went away with focus on it: the caller moves focus (to the filter button). */
    onempty?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  const removable = $derived(removableFilters(filters, model));
  const count = $derived(countActive(filters, model));
  let scroller = $state<HTMLDivElement>();
  let overflow = $state({ start: false, end: false });

  /** Room kept beside a revealed chip, so the edge fade never covers it. */
  const EDGE = 16;

  function measure() {
    if (!scroller) return;
    const { scrollLeft, clientWidth, scrollWidth } = scroller;
    overflow = { start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 };
  }

  /** A chip's left edge in the strip's content, whatever positioned boxes sit between them (a chip that leaves). */
  function offsetIn(chip: HTMLElement): number {
    let left = 0;

    for (let node: Element | null = chip; node instanceof HTMLElement && node !== scroller; node = node.offsetParent)
      left += node.offsetLeft;

    return left;
  }

  /** Scrolls the strip, and nothing else, until the chip is in full view. */
  function reveal(chip: HTMLElement) {
    if (!scroller) return;
    const left = offsetIn(chip);
    const start = left - EDGE;
    const end = left + chip.offsetWidth + EDGE;

    if (start < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, start);
    else if (end > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = end - scroller.clientWidth;
  }

  /** The chips of a kind that stay: one that leaves is inert until its transition ends. */
  const chips = (kind: string) =>
    [...(scroller?.querySelectorAll<HTMLElement>(`[data-filter-chip="${kind}"]`) ?? [])].filter(
      (chip) => !chip.closest("[inert]"),
    );

  const slots = () => [...(scroller?.querySelectorAll<HTMLElement>("[data-filter-id]") ?? [])];

  $effect(() => {
    if (!scroller) return;
    const observer = new ResizeObserver(measure);

    observer.observe(scroller);

    for (const child of scroller.children) observer.observe(child);

    return () => observer.disconnect();
  });

  /** What the strip showed as on at the last change: the chips pressed and the removable ones. */
  let shown: { signature: string; removable: Set<string> } | undefined;

  // After a filter change the owner sees what the list is narrowed by: the chip that holds focus stays in view (the
  // one pressed, or the one focus moved to after a removal), else the chip the change added comes into view (a filter
  // set in the menu sits past the quick chips), else the first chip that is on. A read that changes no chip leaves
  // the strip where the owner scrolled it.
  $effect(() => {
    const ids = removable.map((entry) => entry.id);
    const pressed = model.quick.filter((quick) => quickPressed(filters, quick)).map((quick) => quick.id);
    const signature = [...pressed, "", ...ids].join("\n");
    const before = shown;
    shown = { signature, removable: new Set(ids) };
    const changed = before?.signature !== signature;
    const added = before && ids.find((id) => !before.removable.has(id));

    void tick().then(() => {
      const focused = chips("quick")
        .concat(chips("removable"))
        .find((chip) => chip === document.activeElement);

      const on =
        focused ??
        (added && slots().find((slot) => slot.dataset["filterId"] === added)) ??
        chips("quick").find((chip) => chip.ariaPressed === "true") ??
        chips("removable")[0];

      if (changed && on) reveal(on);
      // With nothing on, the strip goes back to its first chip.
      else if (changed && scroller) scroller.scrollLeft = 0;
      measure();
    });
  });

  async function remove(entry: ActiveFilter<Filters>) {
    const at = removable.findIndex((candidate) => candidate.id === entry.id);
    onchange(clearFilters(model, entry.keys));
    await tick();
    // The chip that took its place, else the one before it, else the filter button.
    const left = chips("removable");
    const next = left[at] ?? left.at(-1);

    if (next) next.focus();
    else onempty?.();
  }

  async function clear() {
    onchange(clearFilters(model));
    await tick();
    onempty?.();
  }
</script>

<div class={["flex h-9 min-w-0 items-center gap-1 sm:h-7", className]}>
  <div
    bind:this={scroller}
    role="group"
    aria-label="Quick filters"
    class="filter-strip relative flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden"
    data-overflow-start={overflow.start || undefined}
    data-overflow-end={overflow.end || undefined}
    onscroll={measure}
    onfocusin={(event) => {
      if (event.target instanceof HTMLElement && event.target.matches("[data-filter-chip]")) reveal(event.target);
    }}
  >
    {#each model.quick as quick (quick.id)}
      <FilterChip
        data-guide={quick.id === "review_requested"
          ? quickPressed(filters, quick)
            ? "pr-filtered"
            : "pr-filter"
          : undefined}
        label={quick.label}
        hint={quick.hint}
        pressed={quickPressed(filters, quick)}
        onpress={() => onchange(pressQuick(filters, quick, model.defaults))}
      />
    {/each}
    {#if removable.length && model.quick.length}
      <span class="h-4 w-px shrink-0 bg-divider" aria-hidden="true" transition:rise></span>
    {/if}
    {#each removable as entry (entry.id)}
      <span class="flex shrink-0" data-filter-id={entry.id} animate:reorder in:pop out:pop>
        <FilterChip label={entry.label} removable onpress={() => void remove(entry)} />
      </span>
    {/each}
  </div>
  <div class="flex size-9 shrink-0 items-center justify-center sm:size-7">
    {#if count > 0}
      <span class="flex" transition:rise>
        <IconButton icon="x-mark" label="Clear filters" size="sm" onclick={() => void clear()} />
      </span>
    {/if}
  </div>
</div>

<style>
  .filter-strip {
    --fade-start: 0px;
    --fade-end: 0px;

    scrollbar-width: none;
    mask-image: linear-gradient(
      to right,
      transparent,
      #000 var(--fade-start),
      #000 calc(100% - var(--fade-end)),
      transparent
    );
  }

  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .filter-strip[data-overflow-start] {
    --fade-start: 1rem;
  }

  .filter-strip[data-overflow-end] {
    --fade-end: 1rem;
  }
</style>
