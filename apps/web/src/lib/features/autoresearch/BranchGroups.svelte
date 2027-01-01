<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName, score } from "@canopy/ui/autoresearch";
  import GroupResults from "./GroupResults.svelte";
  import type { BranchGroup, ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";

  let {
    run,
    index,
    groups,
    expand,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    groups: readonly BranchGroup[];
    expand: (group: BranchGroup) => void;
    class?: ClassValue;
  } = $props();

  const measured = $derived(run.config.mode === "measure");
  const max = $derived(Math.max(...groups.map((group) => group.count)));

  // Only draw edges across a cut when all roots share that recorded parent.
  // Chains stay in one lane. At forks the children move to a new lane.
  const layout = $derived.by(() => {
    const points = new Map<number, { x: number; y: number }>();

    return groups.map((group, i) => {
      const parent = group.parentGroup === undefined ? undefined : points.get(group.parentGroup);
      const fork = parent && groups.some((other) => other !== group && other.parentGroup === group.parentGroup);
      const x = parent ? parent.x + (fork ? 16 : 0) : 14;
      const y = i * 64 + 32;
      points.set(group.first.index, { x, y });

      const path =
        parent &&
        (x === parent.x
          ? `M${x},${parent.y}V${y}`
          : `M${parent.x},${parent.y}V${y - 10}Q${parent.x},${y} ${parent.x + 10},${y}H${x}`);

      return { group, x, y, path };
    });
  });

  const width = $derived(Math.max(...layout.map(({ x }) => x)) + 15);

  function result(trial: ResearchTrial) {
    if (measured) return score(trial.metrics[run.config.metric]);
    const count = trial.sourceCount ?? trial.sources.length;

    return count.toLocaleString() + (count === 1 ? " source" : " sources");
  }
</script>

<div class={["min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-panel p-2", className]}>
  <div class="relative grid min-h-full auto-rows-fr grid-cols-1">
    <svg
      class="pointer-events-none absolute inset-y-0 left-0 z-1 h-full"
      aria-hidden="true"
      {width}
      viewBox={`0 0 ${width} ${64 * groups.length}`}
      preserveAspectRatio="none"
      fill="none"
    >
      {#each layout as item (item.group.first.index)}
        {#if item.path}
          <path
            d={item.path}
            class={item.group.onBestPath ? "stroke-accent" : "stroke-zinc-400/70"}
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
        {/if}
      {/each}
    </svg>
    {#each layout as item (item.group.first.index)}
      {@const group = item.group}
      {@const t = group.first}
      {@const diameter = 8 + Math.round(12 * Math.sqrt(group.count / max))}
      {@const title = !t.index && measured ? baselineLabel(run) : t.hypothesis}
      {@const count = group.count.toLocaleString() + (group.count === 1 ? " trial" : " trials")}
      <button
        type="button"
        class="relative flex min-h-16 min-w-0 cursor-pointer items-center gap-2 rounded-lg py-1 pr-1 pl-(--lane) text-left text-sm/5 tabular-nums focus-ring hover:bg-hover aria-[current=true]:bg-accent/8 @xs/branches:pr-3"
        style:--lane={`${width + 4}px`}
        aria-current={group.selected ? "true" : undefined}
        aria-label={[
          group.count > 1 ? "Expand group" : "Show trial",
          originName(run, t.index),
          count,
          title,
          group.onBestPath && "Best path",
          group.best && `Best · ${originName(run, group.best.index)} · ${result(group.best)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
        {title}
        onclick={() => expand(group)}
      >
        <span
          class={[
            "absolute left-(--offset) z-2 size-(--dot) rounded-full border-2 border-panel",
            group.onBestPath ? "bg-accent" : "bg-zinc-400 dark:bg-zinc-500",
            group.selected && "ring-2 ring-accent",
          ]}
          style:--offset={`${item.x - diameter / 2}px`}
          style:--dot={`${diameter}px`}
        ></span>
        <span class="grid min-w-0 flex-1 grid-cols-1">
          <span class="flex flex-wrap items-center gap-x-2 text-xs/5 text-muted">
            <span class="font-medium text-ink">#{t.index}</span>
            <span>{count}</span>
            {#if group.parent}<span class="whitespace-nowrap">from #{group.parent.index}</span>{/if}
            {#if group.onBestPath}<span class="whitespace-nowrap text-accent">Best path</span>{/if}
          </span>
          <span class="truncate font-medium">{title}</span>
          {#if group.roots > 1}<span class="truncate text-xs/4 text-muted"
              >{group.roots.toLocaleString()} starting points</span
            >{/if}
        </span>
        <GroupResults {group} {index} class="@max-xl/branches:hidden" />
        {#if group.best}
          <span class="grid max-w-1/3 min-w-0 grid-cols-1 text-right @xl/branches:w-28">
            <span class="truncate text-xs/5 text-muted">{measured ? "Best" : "Supported"} #{group.best.index}</span>
            <span class={["truncate font-medium", textTones.emerald]}>{result(group.best)}</span>
          </span>
        {:else}
          <span class="w-28 shrink-0 text-right text-xs/5 text-muted @max-xl/branches:hidden"
            >{measured ? "No eligible result" : "None supported"}</span
          >
        {/if}
        <Icon name="chevron-right" size="sm" />
      </button>
    {/each}
  </div>
</div>
