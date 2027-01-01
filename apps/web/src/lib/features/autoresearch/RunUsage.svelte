<script lang="ts">
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { formatSpan } from "#lib/shared/format.ts";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";

  let { run, class: className }: { run: ResearchRun; class?: ClassValue } = $props();

  const active = $derived(run.status === "running" || run.status === "paused");
  const measured = $derived((run.agentMs ?? 0) + (run.evaluatorMs ?? 0));
  const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

  function span(ms: number) {
    return ms < 1000 ? `${ms.toLocaleString()} ms` : formatSpan(ms);
  }

  function elapsed(now: number) {
    return Math.max(0, (run.finishedAt ?? (active ? now : run.updatedAt)) - run.createdAt);
  }

  function utilization(now: number) {
    return percent.format(Math.min(1, measured / Math.max(1, elapsed(now))));
  }
</script>

<div class={["flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm/5 text-muted tabular-nums", className]}>
  {#if run.workerName}
    <p class="max-w-full truncate font-medium text-ink" title={run.workerName}>{run.workerName}</p>
  {/if}
  <p>
    Elapsed <strong class="font-medium text-ink"><LiveTime {active} format={(now) => span(elapsed(now))} /></strong>
    {#if run.config.maxMinutes}
      / {run.config.maxMinutes.toLocaleString()} min{/if}
  </p>
  {#if run.agentMs !== undefined}
    <p>Agent <strong class="font-medium text-ink">{span(run.agentMs)}</strong></p>
  {/if}
  {#if run.config.mode === "measure" && run.evaluatorMs !== undefined}
    <p>Evaluator <strong class="font-medium text-ink">{span(run.evaluatorMs)}</strong></p>
  {/if}
  {#if measured && (run.config.fleet?.parallelism ?? 1) === 1}
    <p title="Recorded agent and evaluator time as a share of elapsed time, including pauses.">
      Worker time share <strong class="font-medium text-ink"><LiveTime {active} format={utilization} /></strong>
    </p>
  {/if}
  {#if run.tokens !== undefined}<p>{run.tokens.toLocaleString()} {run.tokens === 1 ? "token" : "tokens"}</p>{/if}
  {#if run.costUsd !== undefined || run.costIncomplete || run.config.budgetUsd}
    <p title="Reported or estimated model costs only. One turn can exceed the budget.">
      Model cost <strong class="font-medium text-ink"
        >{run.costUsd === undefined ? "Unknown" : dollars.format(run.costUsd)}</strong
      >
      {#if run.config.budgetUsd}
        / {dollars.format(run.config.budgetUsd)}{/if}
      {#if run.costIncomplete}
        · Incomplete{:else if run.costUsd !== undefined}
        · May include estimates{/if}
    </p>
  {/if}
</div>
