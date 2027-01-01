<script lang="ts">
  import { distance, projectSpan, type Drawing, type Check } from "./drawing.ts";
  import type { Span } from "./measure.ts";

  let { frame, check, span }: { frame: Drawing; check: Check | undefined; span: Span | undefined } = $props();
  const marker = $derived(check && span && projectSpan(frame, check, span));
  const w = $derived(frame.horizontal.length * frame.pixels);
  const h = $derived(frame.vertical.length * frame.pixels);
</script>

{#snippet dimension(length: number, name: string, value: number)}
  <path
    d={`M${-length / 2} -4v-19M${length / 2} -4v-19M${-length / 2} -18h${length}`}
    fill="none"
    stroke="currentColor"
  />
  {#each [-1, 1] as side}
    <path
      transform={`translate(${(length / 2) * side},-18) scale(${side * (length < 22 ? 1 : -1)},1)`}
      d="M0 0l7 -2.6v5.2Z"
      fill="currentColor"
    />
  {/each}
  <text y="-24" fill="currentColor">{name.toUpperCase()} {distance(value)}</text>
{/snippet}

<svg
  aria-hidden="true"
  class="pointer-events-none absolute inset-0 size-full text-xs font-medium text-sky-900 tabular-nums dark:text-sky-200"
  text-anchor="middle"
>
  <g transform={`translate(${frame.width / 2},${frame.height / 2})`}>
    <path
      d={`M${-w / 2 - 9} 0h${w + 18} M0 ${-h / 2 - 9}v${h + 18}`}
      stroke="currentColor"
      stroke-dasharray="10 4 2 4"
      opacity="0.5"
    />
    <g transform={`translate(0,${-h / 2})`}>
      {@render dimension(w, frame.horizontal.name, frame.horizontal.length)}
    </g>
    <g transform={`translate(${-w / 2},0) rotate(-90)`}>
      {@render dimension(h, frame.vertical.name, frame.vertical.length)}
    </g>
  </g>
  {#if marker && span}
    {@const line = `M${-marker.length / 2} 0h${marker.length} M${-marker.length / 2} -5v10M${marker.length / 2} -5v10`}
    <g transform={`translate(${marker.x},${marker.y}) rotate(${marker.rotation})`} class="text-ink">
      <path d={line} class="stroke-panel" stroke-width="4" />
      <path d={line} stroke="currentColor" stroke-width="1.75" />
      <text
        y="-10"
        class="fill-ink stroke-panel font-semibold"
        stroke-width="4"
        stroke-linejoin="round"
        paint-order="stroke">{distance(span.high - span.low)}</text
      >
    </g>
  {/if}
</svg>
