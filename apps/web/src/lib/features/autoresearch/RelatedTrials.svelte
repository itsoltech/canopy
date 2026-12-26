<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName } from "@canopy/ui/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let {
    run,
    trials,
    choose,
    pathTo,
    class: className,
  }: {
    run: ResearchRun;
    trials: readonly ResearchTrial[];
    choose: (index: number) => void;
    pathTo?: number;
    class?: ClassValue;
  } = $props();

  const size = 6;
  let page = $state<number>();
  const last = $derived(Math.ceil(trials.length / size) - 1);
  const position = $derived(Math.min(page ?? (pathTo === undefined ? 0 : last), last));
  const end = $derived(pathTo === undefined ? (position + 1) * size : trials.length - (last - position) * size);
  const start = $derived(Math.max(0, end - size));
  const visible = $derived(trials.slice(start, end));
</script>

<nav
  aria-label={pathTo === undefined ? "Follow-up rounds" : "Branch path"}
  class={["flex flex-wrap items-center gap-x-2 gap-y-1 text-sm/5 text-muted tabular-nums", className]}
>
  {#if pathTo === undefined}<Icon name="git-branch" size="sm" />Follow-ups{/if}
  {#if last > 0}
    <IconButton
      size="sm"
      icon="chevron-left"
      label="Show earlier rounds"
      disabled={position === 0}
      onclick={() => (page = position - 1)}
    />
    <span
      >{(start + 1).toLocaleString()}–{(start + visible.length).toLocaleString()} of {trials.length.toLocaleString()}</span
    >
    <IconButton
      size="sm"
      icon="chevron-right"
      label="Show later rounds"
      disabled={position === last}
      onclick={() => (page = position + 1)}
    />
  {/if}
  {#each visible as target (target.index)}
    <button
      type="button"
      class="cursor-pointer rounded-sm text-accent focus-ring hover:underline"
      aria-label={originName(run, target.index)}
      title={target.hypothesis}
      onclick={() => choose(target.index)}
    >
      {target.index ? "#" + target.index : originName(run, target.index)}
    </button>
    {#if pathTo !== undefined}<Icon name="chevron-right" size="sm" />{/if}
  {/each}
  {#if pathTo !== undefined}
    {#if position < last}…{:else}<span class="font-medium text-ink">#{pathTo}</span>{/if}
  {/if}
</nav>
