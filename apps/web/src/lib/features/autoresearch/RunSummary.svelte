<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import { bestMeasurement, type ResearchRun, type ResearchTrial } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { textTones, type Tone } from "#lib/shared/ui/tone.ts";
  import {
    observed,
    originName,
    comparison,
    change as difference,
    decision,
    goal,
    missedLimit,
    requirement,
    score,
  } from "@canopy/ui/autoresearch";
  import TrialTrend from "./TrialTrend.svelte";

  let {
    run,
    current,
    metric = $bindable(),
    choose,
    class: className,
  }: {
    run: ResearchRun;
    current: ResearchTrial;
    metric: string;
    choose: (index: number) => void;
    class?: ClassValue;
  } = $props();

  const config = $derived(run.config);
  const baseline = $derived(run.trials.find((trial) => !trial.index));
  const best = $derived(bestMeasurement(run));
  const raw = $derived(observed(run));
  const outside = $derived(baseline && missedLimit(config, baseline));
  const showRaw = $derived(!!raw && raw.index !== 0 && !!missedLimit(config, raw));

  const change = $derived.by(() => {
    const before = baseline?.metrics[config.metric];
    const after = best?.metrics[config.metric];

    if (before === after) return;
    const delta = difference(after, before);

    return comparison(before, after) ?? (delta && delta + " vs baseline");
  });

  const sources = $derived(run.sourceCount ?? new Set(run.trials.flatMap((trial) => trial.sources)).size);

  const reviews = $derived(
    (["supported", "contradicted", "uncertain", "pending"] as const).map((key) => ({
      key,
      label:
        key === "pending" && run.status !== "running" && run.status !== "paused" ? "Unfinished" : decision[key].label,
      count: run.trials.filter((trial) => trial.decision === key).length,
      color: textTones[decision[key].tone],
    })),
  );
</script>

{#snippet result(label: string, trial: ResearchTrial | undefined, tone?: Tone)}
  <button
    type="button"
    class="flex max-w-full flex-1 flex-col gap-0.5 rounded-lg p-1 text-left focus-ring enabled:cursor-pointer enabled:hover:bg-hover"
    disabled={!trial}
    aria-pressed={current.index === trial?.index}
    onclick={() => trial && choose(trial.index)}
  >
    <span class="text-xs/5 whitespace-nowrap text-muted sm:text-sm/5">{label}</span>
    <strong class={["text-lg/7 font-semibold wrap-break-word sm:text-2xl/8", tone && textTones[tone]]}
      >{score(trial?.metrics[config.metric])}</strong
    >
    <span class={["text-xs/5", tone ? textTones[tone] : "text-muted"]}>
      {#if !trial}None yet
      {:else if label === "Baseline"}{outside ? "Outside limit" : baselineLabel(run)}
      {:else}
        {originName(run, trial.index)}
        {#if tone === "amber"}
          · Outside limit{/if}
      {/if}
    </span>
  </button>
{/snippet}

<section
  aria-label="Results"
  class={[
    "grid min-w-0 grid-cols-1 gap-4 border-y border-divider py-3 tabular-nums",
    config.mode === "measure" && "@4xl:grid-cols-2 @4xl:gap-8",
    className,
  ]}
>
  {#if config.mode === "measure"}
    <div class="grid min-w-0 grid-cols-1 content-start gap-1">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm/5">
        <span class="font-medium">{goal(config)}</span>
        {#if config.guardMetric}<span class="flex items-start gap-1.5 text-muted"
            ><span class="flex h-lh items-center"><Icon name="shield-check" size="sm" /></span>{requirement(
              config,
            )}</span
          >{/if}
      </div>
      {#if config.guards?.length}
        {@const limits = config.guards}
        <Disclosure class="min-w-0" summaryClass="w-fit text-sm/5 text-muted">
          {#snippet summary()}{config.guardMetric ? "Additional limits" : "Metric limits"} ({limits.length}){/snippet}
          {#each limits as guard}
            <p>{guard.metric} {guard.direction === "max" ? "≥" : "≤"} {score(guard.limit)}</p>
          {/each}
        </Disclosure>
      {/if}
      <div class="-mx-1 flex flex-wrap">
        {@render result("Baseline", baseline, outside ? "amber" : undefined)}
        {@render result("Best eligible", best, "emerald")}
        {#if showRaw}{@render result("Best observed", raw, "amber")}{/if}
      </div>
      {#if change}<p class="text-xs/4 text-muted">Best eligible · {change}</p>{/if}
    </div>
    <TrialTrend {run} {current} {choose} bind:metric class="self-start" />
  {:else}
    <div class="flex flex-wrap items-center gap-x-8 gap-y-2">
      <div class="flex min-w-0 grow flex-wrap gap-x-7 gap-y-1">
        {#each reviews as review (review.key)}
          {#if review.key !== "pending" || review.count}
            <p class="flex items-center gap-2">
              <strong class={["text-xl/7 font-semibold", review.color]}>{review.count.toLocaleString()}</strong
              >{review.label}
            </p>
          {/if}
        {/each}
      </div>
      <p class="flex items-center gap-2 text-muted">
        <Icon name="globe-alt" size="sm" />{sources.toLocaleString()} unique {sources === 1 ? "source" : "sources"}
      </p>
    </div>
    <div class="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
      {#each reviews as review (review.key)}
        {#if review.count}<div class={["bg-current", review.color]} style:flex-grow={review.count}></div>{/if}
      {/each}
    </div>
  {/if}
</section>
