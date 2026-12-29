<script lang="ts">
  import {
    CreativeLayerTree,
    type CreativeLayer,
    type CreativePreview,
    type CreativeSelection,
  } from "@canopy/domain/creative-preview";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import type { ClipTiming } from "./clip-time.ts";
  import { clamp, frameLabel, segment, selectLayer } from "./timeline-scale.ts";

  let {
    preview,
    layers,
    layerCount,
    view,
    selected,
    timing,
    editable,
    onselect,
    class: className,
  }: {
    preview: CreativePreview;
    layers: readonly CreativeLayer[];
    layerCount: number;
    view: CreativeSelection;
    selected: CreativeLayer | undefined;
    timing: ClipTiming | undefined;
    editable: boolean;
    onselect: (selection: CreativeSelection) => void;
    class?: ClassValue;
  } = $props();

  const types = {
    sequence: { icon: "square-2-stack", name: "Sequence", color: "text-violet-700 dark:text-violet-400" },
    video: { icon: "play", name: "Video", color: "text-sky-700 dark:text-sky-400" },
    image: { icon: "photo", name: "Image", color: "text-amber-700 dark:text-amber-400" },
    audio: { icon: "musical-note", name: "Audio", color: "text-emerald-700 dark:text-emerald-400" },
    title: { icon: "document-text", name: "Title", color: "text-rose-700 dark:text-rose-400" },
  } satisfies Record<CreativeLayer["type"], { icon: IconName; name: string; color: string }>;

  const id = $props.id();
  let list = $state<HTMLDivElement>();
  let row = $state(0);
  let height = $state(0);
  let top = $state(0);
  let cursor = $state(0);
  let written: number | undefined;

  // The array grows in place. A new batch may add children to a previously mounted leaf.
  const tree = new CreativeLayerTree();
  let folds = $state(0);

  const projection = $derived.by(() => {
    tree.sync(layers, layerCount);

    void folds;

    return { tree, count: tree.length };
  });

  // Browsers clamp very tall boxes. Compress only the native scrollbar's travel, keeping
  // a separate logical position so consecutive keyboard steps can share one physical pixel.
  const extent = $derived(Math.max(0, projection.count * row - height));
  const travel = $derived(Math.min(extent, 2 ** 22));
  const scale = $derived(extent ? travel / extent : 1);
  const offset = $derived(clamp(top, 0, extent));
  const first = $derived(row ? Math.floor(offset / row) : 0);
  const page = $derived(row ? Math.max(1, Math.floor(height / row)) : 1);
  const start = $derived(Math.max(0, first - 1));

  const last = $derived(row ? Math.floor((offset + height) / row) - 1 : 0);
  const active = $derived(clamp(cursor, first, Math.min(last, projection.count - 1)));

  const activeIndex = $derived(projection.tree.at(active));
  const selectedIndex = $derived(selected ? layers.indexOf(selected) : -1);

  const visible = $derived.by(() => {
    const end = Math.min(projection.count, first + page + 3);
    const rows = [];

    for (let at = start; at < end; at++) {
      const index = tree.at(at);
      const layer = layers[index];

      if (!layer) continue;
      rows.push({
        index,
        layer,
        level: tree.level(index),
        position: tree.position(index),
        siblings: tree.siblings(index),
        expanded: tree.expandable(index) ? !tree.collapsed(index) : undefined,
      });
    }

    return rows;
  });

  function scroll() {
    if (!list || !travel || list.scrollTop === written) return;
    written = undefined;
    top = list.scrollTop >= travel ? extent : Math.max(0, list.scrollTop / scale);
  }

  function syncScroll() {
    if (!list) return;
    list.scrollTop = offset * scale;
    written = list.scrollTop;
  }

  // Reapply the logical scroll after the spacer changes, including when a fold
  // takes the list out of the compressed range.
  $effect(() => {
    void folds;
    void scale;
    void height;
    void row;
    untrack(() => {
      top = offset;
      syncScroll();
    });
  });

  function reveal(at: number) {
    cursor = clamp(at, 0, projection.count - 1);
    top = clamp(offset, (cursor + 1) * row - Math.max(height, row), cursor * row);
    syncScroll();
  }

  // The inspector can take space from the bottom of the list after an asynchronous lookup.
  // Keep the selected row on screen only if it was in view before the resize.
  let priorHeight = 0;

  $effect(() => {
    const next = height;
    untrack(() => {
      if (next && next < priorHeight && selected && row) {
        const at = tree.row(selectedIndex);

        if (at >= 0 && at * row >= offset && at * row < offset + priorHeight && (at + 1) * row > offset + next)
          reveal(at);
      }

      priorHeight = next;
    });
  });

  function toggle(index: number) {
    const at = tree.row(index);

    if (at < 0) return;
    tree.toggle(index);
    folds++;
    reveal(at);
    list?.focus({ preventScroll: true });
  }

  function choose(index: number) {
    const layer = layers[index];

    if (!layer) return;
    const selection = selectLayer(preview, layer);

    if (!selection) return;
    reveal(tree.row(index));
    list?.focus({ preventScroll: true });
    onselect(selection);
  }

  export function selectParent() {
    if (!selected) return;
    const parent = tree.parent(selectedIndex);

    if (parent < 0) return;

    for (let i = tree.parent(parent); i >= 0; i = tree.parent(i)) {
      if (tree.collapsed(i)) {
        tree.toggle(i);
        folds++;
      }
    }

    choose(parent);
  }

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    switch (event.key) {
      case "ArrowLeft": {
        const parent = tree.parent(activeIndex);

        if (tree.expandable(activeIndex) && !tree.collapsed(activeIndex)) toggle(activeIndex);
        else if (parent >= 0) reveal(tree.row(parent));
        break;
      }

      case "ArrowRight":
        if (tree.collapsed(activeIndex)) toggle(activeIndex);
        else if (tree.expandable(activeIndex)) reveal(active + 1);
        break;
      case "ArrowUp":
        reveal(active - 1);
        break;
      case "ArrowDown":
        reveal(active + 1);
        break;
      case "PageUp":
        reveal(active - page);
        break;
      case "PageDown":
        reveal(active + page);
        break;
      case "Home":
        reveal(0);
        break;
      case "End":
        reveal(projection.count - 1);
        break;
      case "Enter":
        choose(activeIndex);
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#snippet handle(side: "from" | "to")}
  <span
    data-trim={side}
    class={[
      "group/trim absolute inset-y-0 flex w-(--grip) cursor-ew-resize [--grip:0.75rem] pointer-coarse:[--grip:1.25rem]",
      side === "from" ? "left-[min(0px,30%-var(--grip))]" : "right-[min(0px,30%-var(--grip))] justify-end",
    ]}
    {@attach tooltip(side === "from" ? "Trim start" : "Trim end", { region: true })}
  >
    <span class="grid w-1.5 place-items-center rounded-sm bg-current group-hover/trim:bg-accent">
      <span class="h-1/2 w-0.5 rounded-full bg-surface"></span>
    </span>
  </span>
{/snippet}

<div
  class={[
    "group/layers relative min-h-0 scroll-stable overflow-x-hidden overflow-y-auto overscroll-contain outline-none",
    className,
  ]}
  bind:this={list}
  bind:clientHeight={height}
  role="tree"
  aria-label="Detected layers"
  aria-activedescendant="{id}-{activeIndex}"
  tabindex="0"
  onscroll={scroll}
  onkeydown={keydown}
>
  <div aria-hidden="true" class="pointer-events-none absolute h-(--track-height)" bind:offsetHeight={row}></div>
  <div class="relative [overflow-anchor:none]" style:height="{height + travel}px">
    <div class="sticky top-0 overflow-hidden" style:height="{height}px">
      <div style:transform="translateY({start * row - offset}px)">
        {#each visible as { index, layer, level, position, siblings, expanded } (index)}
          {@const type = types[layer.type]}
          {@const time = layer === selected && timing?.layer === layer ? timing : undefined}
          {@const selection = time ?? selectLayer(preview, layer)}
          {@const clip = segment(view, selection)}
          <button
            type="button"
            role="treeitem"
            tabindex="-1"
            id="{id}-{index}"
            aria-level={level}
            aria-posinset={position}
            aria-setsize={siblings}
            aria-expanded={expanded}
            aria-selected={selected === layer}
            aria-disabled={!selection}
            aria-label="{type.name} · {layer.name}"
            class={[
              "group/row grid w-full grid-cols-[var(--gutter)_1fr] items-stretch text-left hover:bg-hover aria-selected:bg-accent/10 aria-selected:font-medium",
              activeIndex === index &&
                "group-focus-visible/layers:outline-2 group-focus-visible/layers:-outline-offset-2 group-focus-visible/layers:outline-accent",
            ]}
            style:height="{row}px"
            onpointerdown={(event) => event.preventDefault()}
            onclick={(event) => {
              // The timeline handles pointer taps and drags on the track. Keep assistive clicks and label taps.
              const target = event.target instanceof Element ? event.target : undefined;

              if (target?.closest("[data-disclosure]")) toggle(index);
              else if (!event.detail || !target?.closest("[data-time]")) choose(index);
            }}
          >
            <span
              class={["@container/gutter flex min-w-0 items-center pr-2", selection ? "cursor-pointer" : "text-muted"]}
              style:padding-left={level > 1 ? `min(15%, ${(level - 1) * 0.625}rem)` : undefined}
            >
              <span
                aria-hidden="true"
                data-disclosure={expanded === undefined ? undefined : ""}
                class="grid h-full w-6 shrink-0 place-items-center rounded-sm data-disclosure:hover:bg-ink/8 pointer-coarse:w-10"
                {@attach expanded === undefined
                  ? undefined
                  : tooltip(expanded ? "Collapse layer" : "Expand layer", { region: true })}
              >
                {#if expanded !== undefined}
                  <Icon name={expanded ? "chevron-down" : "chevron-right"} size="sm" />
                {:else}
                  <Icon name={type.icon} tone="inherit" class={[type.color, "@min-[7rem]/gutter:hidden"]} />
                {/if}
              </span>
              <span class="flex min-w-0 items-center gap-1.5">
                <Icon name={type.icon} tone="inherit" class={[type.color, "@max-[7rem]/gutter:hidden"]} />
                <span class="truncate" {@attach tooltip(`${type.name} · ${layer.name}`, { region: true })}
                  >{layer.name}</span
                >
              </span>
            </span>
            <span data-time class="relative min-w-0 cursor-crosshair touch-pan-y overflow-hidden">
              {#if clip}
                <span
                  data-clip={index}
                  class={[
                    "@container/clip absolute inset-y-1 flex min-w-0.5 items-center rounded-sm bg-current/15 group-hover/row:bg-current/25 group-aria-selected/row:inset-ring-2 group-aria-selected/row:inset-ring-current",
                    editable && time?.move ? "cursor-move" : "cursor-pointer",
                    !(editable && time?.trim) && "overflow-hidden border-l-2 border-current",
                    type.color,
                  ]}
                  style:left="min({clip.left}%, 100% - 2px)"
                  style:width="{clip.width}%"
                  aria-hidden="true"
                >
                  <span class="truncate px-2 text-ink @max-[3rem]/clip:hidden">
                    {#if selection}
                      <span class="@max-[7rem]/clip:hidden">
                        {frameLabel(selection)}
                      </span>
                      <span class="@min-[7rem]/clip:hidden">{layer.name}</span>
                    {/if}
                  </span>
                  {#if editable && time?.trim}
                    {#if time.move && time.from >= view.from}{@render handle("from")}{/if}
                    {#if time.to <= view.to}{@render handle("to")}{/if}
                  {/if}
                </span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </div>
  </div>
</div>
