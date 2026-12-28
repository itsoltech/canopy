<script lang="ts">
  import type { CreativeLayer, CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { clamp, frameLabel, segment, selectLayer } from "./timeline-scale.ts";

  let {
    preview,
    layers,
    layerCount,
    view,
    selected,
    onselect,
    class: className,
  }: {
    preview: CreativePreview;
    layers: readonly CreativeLayer[];
    layerCount: number;
    view: CreativeSelection;
    selected: CreativeLayer | undefined;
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

  // Browsers clamp very tall boxes. Compress only the native scrollbar's travel, keeping
  // a separate logical position so consecutive keyboard steps can share one physical pixel.
  const extent = $derived(Math.max(0, layerCount * row - height));
  const travel = $derived(Math.min(extent, 2 ** 22));
  const offset = $derived(clamp(top, 0, extent));
  const first = $derived(row ? Math.floor(offset / row) : 0);
  const page = $derived(row ? Math.max(1, Math.floor(height / row)) : 1);
  const start = $derived(Math.max(0, first - 1));

  // Incoming batches append to a raw array. Only replace the visible slice if its bounds change.
  const end = $derived(Math.min(layerCount, first + page + 3));
  const visible = $derived(layers.slice(start, end));
  const last = $derived(row ? Math.floor((offset + height) / row) - 1 : 0);
  const active = $derived(clamp(cursor, first, Math.min(last, layerCount - 1)));

  function scroll() {
    if (!list || !travel || list.scrollTop === written) return;
    written = undefined;
    top = travel === extent ? list.scrollTop : clamp(list.scrollTop / travel, 0, 1) * extent;
  }

  function syncScroll() {
    if (!list || !extent) return;
    list.scrollTop = (offset / extent) * travel;
    written = list.scrollTop;
  }

  // While the stream grows, keep the same logical row under a compressed scrollbar.
  $effect(() => {
    if (extent > travel) untrack(syncScroll);
  });

  function reveal(index: number) {
    cursor = clamp(index, 0, layerCount - 1);
    top = clamp(offset, (cursor + 1) * row - Math.max(height, row), cursor * row);
    syncScroll();
  }

  function choose(index: number) {
    const layer = layers[index];

    if (!layer) return;
    const selection = selectLayer(preview, layer);

    if (!selection) return;
    reveal(index);
    list?.focus({ preventScroll: true });
    onselect(selection);
  }

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    switch (event.key) {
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
        reveal(layerCount - 1);
        break;
      case "Enter":
      case " ":
        choose(active);
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div
  class={[
    "group/layers relative min-h-0 scroll-stable overflow-x-hidden overflow-y-auto overscroll-contain outline-none",
    className,
  ]}
  bind:this={list}
  bind:clientHeight={height}
  role="listbox"
  aria-label="Detected layers"
  aria-activedescendant="{id}-{active}"
  tabindex="0"
  onscroll={scroll}
  onkeydown={keydown}
>
  <div aria-hidden="true" class="pointer-events-none absolute h-(--track-height)" bind:offsetHeight={row}></div>
  <div class="relative [overflow-anchor:none]" style:height="{height + travel}px">
    <div class="sticky top-0 overflow-hidden" style:height="{height}px">
      <div style:transform="translateY({start * row - offset}px)">
        {#each visible as layer, index (start + index)}
          {@const i = start + index}
          {@const type = types[layer.type]}
          {@const selection = selectLayer(preview, layer)}
          {@const clip = segment(view, selection)}
          <button
            type="button"
            role="option"
            tabindex="-1"
            id="{id}-{i}"
            aria-posinset={i + 1}
            aria-setsize={layerCount}
            aria-selected={selected === layer}
            aria-disabled={!selection}
            aria-label="{type.name} · {layer.name}"
            class={[
              "group/row grid w-full grid-cols-[var(--gutter)_1fr] items-stretch text-left hover:bg-hover aria-selected:bg-accent/10 aria-selected:font-medium",
              active === i &&
                "group-focus-visible/layers:outline-2 group-focus-visible/layers:-outline-offset-2 group-focus-visible/layers:outline-accent",
            ]}
            style:height="{row}px"
            onpointerdown={(event) => event.preventDefault()}
            onclick={(event) => {
              // The timeline handles pointer taps and drags on the track. Keep assistive clicks and label taps.
              if (!event.detail || !(event.target instanceof Element && event.target.closest("[data-time]"))) choose(i);
            }}
          >
            <span
              class={["flex min-w-0 items-center gap-1.5 px-2", selection ? "cursor-pointer" : "text-muted"]}
              style:padding-left={layer.depth ? `min(20%, ${0.5 + layer.depth * 0.5}rem)` : undefined}
            >
              <Icon name={type.icon} tone="inherit" class={type.color} />
              <TruncatedText text={layer.name} hint={type.name} />
            </span>
            <span data-time class="relative min-w-0 cursor-crosshair touch-pan-y overflow-hidden">
              {#if clip}
                <span
                  data-clip={i}
                  class={[
                    "@container/clip absolute inset-y-1 flex min-w-0.5 cursor-pointer items-center overflow-hidden rounded-sm border-l-2 border-current bg-current/15 group-hover/row:bg-current/25 group-aria-selected/row:inset-ring-2 group-aria-selected/row:inset-ring-current",
                    type.color,
                  ]}
                  style:left="min({clip.left}%, 100% - 2px)"
                  style:width="{clip.width}%"
                  aria-hidden="true"
                >
                  <span class="truncate px-1.5 text-ink @max-[3rem]/clip:hidden">
                    {#if selection}
                      <span class="@max-[7rem]/clip:hidden">
                        {frameLabel(selection)}
                      </span>
                      <span class="@min-[7rem]/clip:hidden">{layer.name}</span>
                    {/if}
                  </span>
                </span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </div>
  </div>
</div>
