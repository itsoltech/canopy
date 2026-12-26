<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName } from "@canopy/ui/autoresearch";
  import { branchMap, type BranchScope, type BranchGroup, type ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import { SvelteFlowProvider } from "@xyflow/svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import BranchGroups from "./BranchGroups.svelte";
  import TrialMap from "./TrialMap.svelte";

  let {
    run,
    index,
    current,
    metric,
    choose,
    scopes = $bindable(),
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    current: ResearchTrial;
    metric: string;
    choose: (id: number, inspect?: boolean) => void;
    scopes: BranchScope[];
    class?: ClassValue;
  } = $props();

  const scope = $derived(scopes.at(-1));
  const map = $derived(branchMap(index, scope, current.index));

  const label = $derived.by(() => {
    if (scope?.around !== undefined) return "Around " + originName(run, scope.around);

    if (scope?.pathTo !== undefined) return "Path to " + originName(run, scope.pathTo);

    if (scope?.first !== undefined) return "Group from " + originName(run, scope.first);

    if (scope?.root !== undefined) return "Branch from " + originName(run, scope.root);

    return "Whole run";
  });

  function expand(group: BranchGroup) {
    choose(group.selected ? current.index : (group.best?.index ?? group.first.index), group.count === 1);

    if (group.count > 1) scopes = [...scopes, group.scope];
    else if (index.size(group.first.index) > 1) scopes = [...scopes, { around: group.first.index }];
  }
</script>

<div class={["@container/branches flex min-h-0 min-w-0 flex-col", className]}>
  {#if scopes.length || map.groups.length}
    <div
      class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-divider bg-surface px-2 py-1.5 text-sm/5 tabular-nums"
    >
      {#if scopes.length}
        <IconButton
          icon="arrow-uturn-left"
          label="Collapse group"
          size="sm"
          onclick={() => (scopes = scopes.slice(0, -1))}
        />
        <Button size="sm" variant="ghost" onclick={() => (scopes = [])}>Show all</Button>
      {/if}
      <p class="min-w-0 grow truncate px-1 font-medium" title={label}>{label} · {map.count.toLocaleString()}</p>
      {#if map.groups.length}
        <Button
          size="sm"
          variant="ghost"
          icon="circle-dot"
          onclick={() => (scopes = [...scopes, { around: current.index }])}>Locate #{current.index}</Button
        >
      {/if}
    </div>
  {/if}
  {#key scope}
    <div class="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1" in:swap>
      {#if map.groups.length}
        <BranchGroups {run} {index} groups={map.groups} {expand} />
      {:else}
        <SvelteFlowProvider>
          <TrialMap {run} trials={map.trials} {current} {metric} {choose} />
        </SvelteFlowProvider>
      {/if}
    </div>
  {/key}
</div>
