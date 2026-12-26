<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName, outcome, score } from "@canopy/ui/autoresearch";
  import { topBranches, type ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import type { ClassValue } from "svelte/elements";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let {
    run,
    index,
    choose,
    focus,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    choose: (id: number) => void;
    focus: (id: number, best: boolean, target: number) => void;
    class?: ClassValue;
  } = $props();

  const latest = $derived(run.trials.at(-1));

  const pending = $derived(
    latest?.decision === "pending" && (run.status === "running" || run.status === "paused") ? latest : undefined,
  );

  const recent = $derived(
    run.trials
      .slice(-4 - (run.infrastructure?.pending.length ?? 0))
      .filter((t) => t.index && t.decision !== "pending")
      .slice(pending ? -1 : -2)
      .reverse(),
  );

  const branches = $derived(run.trials.some((t) => t.parentIndex !== undefined) ? topBranches(index) : []);
  const measured = $derived(run.config.mode === "measure");

  function result(t: ResearchTrial) {
    if (measured) return score(t.metrics[run.config.metric]);
    const count = t.sourceCount ?? t.sources.length;

    return count.toLocaleString() + (count === 1 ? " source" : " sources");
  }
</script>

{#snippet finding(t: ResearchTrial)}
  {@const status = outcome(run, t)}
  <button
    type="button"
    class="flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-md py-0.5 text-left focus-ring hover:bg-hover"
    title={t.hypothesis}
    onclick={() => choose(t.index)}
  >
    <span class="shrink-0 text-muted">#{t.index}</span>
    <span class="min-w-0 flex-1 truncate">{t.hypothesis}</span>
    {#if t.decision !== "pending"}
      <span class={["max-w-1/3 truncate", textTones[status.tone]]}>{status.label}</span>
      {#if measured}<span class="max-w-1/4 truncate font-medium">{result(t)}</span>{/if}
    {/if}
  </button>
{/snippet}

{#if pending || recent.length}
  <section
    aria-label="Research highlights"
    class={[
      "grid min-w-0 grid-cols-1 gap-3 text-sm/5 tabular-nums",
      branches.length && "@4xl:grid-cols-2 @4xl:gap-8",
      className,
    ]}
  >
    <div class="grid min-w-0 grid-cols-1 content-start gap-1">
      {#if pending}
        <h2 class="font-medium">{run.infrastructure?.pending.length ? "Latest proposal" : "Current hypothesis"}</h2>
        {@render finding(pending)}
      {/if}
      {#if recent.length}
        <h2 class="font-medium">{recent.length === 1 ? "Latest result" : "Latest results"}</h2>
        {#each recent as trial (trial.index)}{@render finding(trial)}{/each}
      {/if}
    </div>
    {#if branches.length}
      <div class="grid min-w-0 grid-cols-1 content-start gap-1">
        <div class="flex flex-wrap justify-between gap-x-3">
          <h2 class="font-medium">Promising branches</h2>
          <p class="min-w-0 truncate text-muted">
            {measured ? "Best eligible · " + run.config.metric : "Supported · Most sources"}
          </p>
        </div>
        {#each branches as branch (branch.root.index)}
          <button
            type="button"
            class="flex min-w-0 cursor-pointer items-center gap-2 rounded-md py-0.5 text-left focus-ring hover:bg-hover"
            title={`Show branch from ${originName(run, branch.root.index)} · ${branch.root.hypothesis}`}
            onclick={() => focus(branch.root.index, false, branch.best.index)}
          >
            <Icon name="git-branch" size="sm" />
            <span class="shrink-0 text-muted">#{branch.root.index}</span>
            <span class="min-w-0 flex-1 truncate">{branch.root.hypothesis}</span>
            <span class="shrink-0 text-muted">#{branch.best.index}</span>
            <span class="max-w-1/3 truncate font-medium">{result(branch.best)}</span>
          </button>
        {/each}
      </div>
    {/if}
  </section>
{/if}
