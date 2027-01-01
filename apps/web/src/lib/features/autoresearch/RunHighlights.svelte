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
      .slice(-4)
      .reverse(),
  );

  const measured = $derived(run.config.mode === "measure");

  const branches = $derived(measured && run.trials.some((t) => t.parentIndex !== undefined) ? topBranches(index) : []);
</script>

{#snippet finding(t: ResearchTrial)}
  {@const status = outcome(run, t)}
  <button
    type="button"
    class="grid w-full min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-1 py-2 text-left focus-ring hover:bg-hover @sm:grid-cols-[auto_minmax(0,1fr)_auto]"
    title={t.hypothesis}
    onclick={() => choose(t.index)}
  >
    <span class="shrink-0 text-muted">#{t.index}</span>
    <span class="line-clamp-2 min-w-0 flex-1">{t.hypothesis}</span>
    <span class="col-start-2 flex min-w-0 flex-wrap gap-x-3 @sm:col-start-3">
      <span class={textTones[status.tone]}>{status.label}</span>
      {#if measured}<span class="max-w-32 truncate font-medium">{score(t.metrics[run.config.metric])}</span>{/if}
    </span>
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
        <div class="mb-3 grid min-w-0 grid-cols-1 gap-1.5 border-b border-divider pb-4">
          <h2 class="text-muted">
            {run.infrastructure?.pending.length ? "Latest proposal" : "Current hypothesis"} · #{pending.index}
          </h2>
          <button
            type="button"
            class="max-w-3xl cursor-pointer rounded-md text-left text-base/6 font-semibold focus-ring hover:text-accent"
            onclick={() => pending && choose(pending.index)}
          >
            <span class="line-clamp-3">{pending.hypothesis}</span>
          </button>
        </div>
      {/if}
      {#if recent.length}
        <h2 class="font-medium">{recent.length === 1 ? "Latest result" : "Latest results"}</h2>
        <div class="grid min-w-0 grid-cols-1 divide-y divide-divider">
          {#each recent as trial (trial.index)}{@render finding(trial)}{/each}
        </div>
      {/if}
    </div>
    {#if branches.length}
      <div class="grid min-w-0 grid-cols-1 content-start gap-1">
        <div class="flex flex-wrap justify-between gap-x-3">
          <h2 class="font-medium">Promising branches</h2>
          <p class="min-w-0 truncate text-muted">
            Best eligible · {run.config.metric}
          </p>
        </div>
        <div class="grid min-w-0 grid-cols-1 divide-y divide-divider">
          {#each branches as branch (branch.root.index)}
            <button
              type="button"
              class="flex min-w-0 cursor-pointer items-start gap-2 px-1 py-2 text-left focus-ring hover:bg-hover"
              title={`Show branch from ${originName(run, branch.root.index)} · ${branch.root.hypothesis}`}
              onclick={() => focus(branch.root.index, false, branch.best.index)}
            >
              <span class="flex h-lh items-center"><Icon name="git-branch" size="sm" /></span>
              <span class="shrink-0 text-muted">#{branch.root.index}</span>
              <span class="line-clamp-2 min-w-0 flex-1">{branch.root.hypothesis}</span>
              <span class="shrink-0 text-muted">#{branch.best.index}</span>
              <span class="max-w-1/3 truncate font-medium">{score(branch.best.metrics[run.config.metric])}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </section>
{/if}
