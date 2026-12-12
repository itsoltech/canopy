<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Axis, Viewer } from "./viewer.ts";
  import Delayed from "#lib/shared/ui/Delayed.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let {
    canvas = $bindable(),
    width = $bindable(),
    height = $bindable(),
    inline,
    viewer,
    ready,
    error,
    axes,
    cad = false,
    children,
  }: {
    canvas: HTMLCanvasElement | undefined;
    width: number;
    height: number;
    inline: boolean;
    viewer: Pick<Viewer, "keydown" | "enableZoom"> | undefined;
    ready: boolean;
    error: string;
    axes: Axis[];
    cad?: boolean;
    children?: Snippet;
  } = $props();

  const help = $props.id();
</script>

<div
  bind:clientWidth={width}
  bind:clientHeight={height}
  class={[
    "relative flex-1",
    cad ? (inline ? "drawing min-h-[clamp(15rem,36dvh,23rem)]" : "drawing min-h-48") : "min-h-0",
  ]}
>
  {#if !cad}<p id={help} class="sr-only">
      Use the arrow keys to rotate, plus and minus to zoom, and Home to reset.
    </p>{/if}
  <canvas
    bind:this={canvas}
    aria-label="3D model"
    aria-describedby={cad ? undefined : help}
    tabindex={ready && !error && !cad ? 0 : -1}
    class={[
      "absolute inset-0 size-full",
      cad ? "pointer-events-none" : "cursor-grab touch-none focus-ring active:cursor-grabbing",
      (!ready || error) && "invisible",
    ]}
    onkeydown={(event) => viewer?.keydown(event)}
    onwheelcapture={(event) => viewer?.enableZoom(!inline || event.ctrlKey)}
    onpointerdowncapture={() => viewer?.enableZoom(true)}
  ></canvas>
  {#if ready && !error}
    {@render children?.()}
  {/if}
  {#if ready && !error && !cad}
    <svg
      aria-hidden="true"
      viewBox="-40 -40 80 80"
      class="pointer-events-none absolute bottom-1 left-2 size-16 text-xs font-medium sm:size-20"
    >
      {#each axes as axis (axis.name)}
        <g
          class={[
            "fill-current stroke-current",
            axis.name === "X"
              ? "text-rose-600 dark:text-rose-400"
              : axis.name === "Y"
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-blue-600 dark:text-blue-400",
          ]}
        >
          <line x2={axis.x * 22} y2={axis.y * 22} stroke-width="1.5" stroke-linecap="round" />
          <text x={axis.x * 32} y={axis.y * 32} text-anchor="middle" dominant-baseline="central" stroke="none"
            >{axis.name}</text
          >
        </g>
      {/each}
    </svg>
  {/if}
  {#if error}
    <p role="alert" class="grid h-full place-items-center p-4 text-center text-base text-muted sm:text-sm">{error}</p>
  {:else if !ready}
    <Delayed>
      <p role="status" class="flex h-full items-center justify-center gap-2 text-sm text-muted">
        <Spinner /> Opening the 3D model…
      </p>
    </Delayed>
  {/if}
</div>

<style>
  .drawing {
    --grid: color-mix(in srgb, currentColor 6%, transparent);
    background-image:
      linear-gradient(var(--grid) 1px, transparent 1px), linear-gradient(90deg, var(--grid) 1px, transparent 1px);
    background-size: 24px 24px;
    background-position: center;
  }
</style>
