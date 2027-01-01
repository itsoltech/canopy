<script lang="ts">
  import "@xyflow/svelte/dist/style.css";
  import { Background, MiniMap, SvelteFlow, useSvelteFlow } from "@xyflow/svelte";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { duration } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { arrange, provideBranchMap, tree } from "./tree.ts";
  import TrialNode from "./TrialNode.svelte";

  let {
    run,
    trials,
    current,
    metric,
    choose,
    class: className,
  }: {
    run: ResearchRun;
    trials: readonly ResearchTrial[];
    current: ResearchTrial;
    metric: string;
    choose: (index: number) => void;
    class?: ClassValue;
  } = $props();

  provideBranchMap({
    get run() {
      return run;
    },
    get metric() {
      return metric;
    },
    choose: (index) => choose(index),
  });

  let width = $state(0);
  let height = $state(0);
  const nodeTypes = { trial: TrialNode };
  const layout = $derived(arrange(trials, width, height));
  const graph = $derived(tree(trials, current, layout));
  const controls = useSvelteFlow();
  let workspace = $state<HTMLDivElement>();
  let ready = $state(false);
  let manual = $state(false);
  const focus = $derived(current.index);
  const count = $derived(trials.length);
  const padding = $derived({ top: 18, bottom: layout.compact ? 54 : 18, x: width < 440 ? 10 : 18 });
  const fitOptions = $derived({ padding, maxZoom: 1.04 });
  const overview = $derived(layout.bounds.height * 0.8 > height || layout.bounds.width * 0.8 > width);
  const motion = $derived(motionPreferences.reduced ? 0 : duration("quick"));

  function center(position: number, extent: number, space: number, scale: number) {
    const visible = space / scale;

    return extent <= visible ? extent / 2 : Math.max(visible / 2, Math.min(position, extent - visible / 2));
  }

  async function reveal(reset: boolean, force = false) {
    await tick();

    if (!workspace || width < 64 || height < 64) return;

    if (reset) await controls.fitView(fitOptions);

    const point = layout.positions.get(focus);

    if (!point) return;
    const node = layout.shape;
    const { x, y, zoom } = controls.getViewport();
    const left = point.x * zoom + x;
    const top = point.y * zoom + y;

    if (
      !force &&
      zoom >= 0.72 &&
      left >= 2 &&
      top >= 2 &&
      left + node.width * zoom <= width - 2 &&
      top + node.height * zoom <= height - 2
    )
      return;

    const scale = force || zoom < 0.72 ? 1 : zoom;
    const cx = center(point.x + node.width / 2, layout.bounds.width, width - padding.x * 2, scale);
    const cy = center(point.y + node.height / 2, layout.bounds.height, height - padding.top - padding.bottom, scale);
    await controls.setCenter(cx, cy + (padding.bottom - padding.top) / (2 * scale), {
      zoom: scale,
      duration: reset ? 0 : motion,
    });
  }

  let previousSize = "";

  $effect(() => {
    if (!ready || !width || !height) return;
    const size = `${width}:${height}:${count}`;
    const resized = size !== previousSize;
    previousSize = size;
    void focus;
    untrack(() => void reveal(resized && !manual));
  });
</script>

<div
  bind:this={workspace}
  bind:clientWidth={width}
  bind:clientHeight={height}
  class={["workspace relative min-h-0 min-w-0 overflow-hidden bg-panel", className]}
>
  <SvelteFlow
    nodes={graph.nodes}
    edges={graph.edges}
    {nodeTypes}
    nodesDraggable={false}
    nodesConnectable={false}
    elementsSelectable={false}
    deleteKey={null}
    panActivationKey={null}
    zoomOnScroll={false}
    preventScrolling={false}
    zoomOnDoubleClick={false}
    minZoom={0.05}
    maxZoom={1.6}
    oninit={() => {
      ready = true;
    }}
    onmovestart={(event) => {
      if (event) manual = true;
    }}
  >
    {#if overview && width > 500}
      <MiniMap
        width={120}
        height={96}
        position="top-right"
        bgColor="var(--theme-surface)"
        maskColor="color-mix(in srgb,var(--theme-panel) 65%,transparent)"
        maskStrokeColor="var(--theme-accent)"
        nodeColor={(node) => (node.id === String(focus) ? "var(--theme-accent)" : "var(--theme-zinc-400)")}
        class="overflow-hidden rounded-lg ring-1 ring-divider"
      />
    {/if}
    <Background gap={18} size={1} patternColor="var(--dots)" />
  </SvelteFlow>
  <div
    class="absolute bottom-3 left-3 flex items-center rounded-lg bg-surface p-0.5 shadow-sm ring-1 ring-divider dark:shadow-none"
  >
    <IconButton
      icon="minus"
      size="sm"
      label="Zoom out"
      onclick={() => {
        manual = true;
        void controls.setZoom(controls.getZoom() / 1.2, { duration: motion });
      }}
    />
    <IconButton
      icon="plus"
      size="sm"
      label="Zoom in"
      onclick={() => {
        manual = true;
        void controls.setZoom(controls.getZoom() * 1.2, { duration: motion });
      }}
    />
    <IconButton
      icon="arrows-pointing-out"
      size="sm"
      label="Fit all branches"
      onclick={() => {
        manual = true;
        void controls.fitView({ ...fitOptions, duration: motion });
      }}
    />
    <IconButton
      icon="circle-dot"
      size="sm"
      label="Center selected trial"
      onclick={() => {
        manual = true;
        void reveal(false, true);
      }}
    />
  </div>
</div>

<style>
  .workspace {
    --dots: color-mix(in srgb, currentColor 14%, transparent);
    --xy-background-color: transparent;
  }
  .workspace :global(.svelte-flow__handle) {
    width: 2px;
    height: 2px;
  }
</style>
