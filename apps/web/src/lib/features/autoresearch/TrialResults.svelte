<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { change, originName, parameterChanges, missedLimit, score } from "@canopy/ui/autoresearch";
  import Values from "./Values.svelte";
  import TrialFiles from "./TrialFiles.svelte";
  import TrialSamples from "./TrialSamples.svelte";
  import FileTransfer from "./FileTransfer.svelte";

  let {
    run,
    trial,
    parent,
    comparing = false,
    class: className,
  }: {
    run: ResearchRun;
    trial: ResearchTrial;
    parent: ResearchTrial | undefined;
    comparing?: boolean;
    class?: ClassValue;
  } = $props();

  const config = $derived(run.config);

  const worker = $derived(
    trial.workerName || run.infrastructure?.nodes.find((node) => node.round === trial.index)?.name,
  );

  const missed = $derived(missedLimit(config, trial));

  const names = $derived(
    [
      ...new Set([
        config.metric,
        config.guardMetric,
        ...Object.keys(trial.metrics),
        ...Object.keys(parent?.metrics ?? {}),
      ]),
    ].filter(Boolean),
  );

  const parameters = $derived(parameterChanges(trial, parent));

  const edits = $derived(
    parameters
      ?.filter((item) => item.changed)
      .flatMap(({ name, value, previous }) => {
        if (previous === undefined) return [{ name, value: value ?? "" }];

        return [
          { name: name + " before", value: previous },
          { name, value: value ?? "Reset to default" },
        ];
      }),
  );

  const inherited = $derived(
    parameters?.flatMap(({ name, value, changed }) => (changed || value === undefined ? [] : [{ name, value }])),
  );

  function tone(name: string) {
    const value = trial.metrics[name];
    const previous = parent?.metrics[name];

    const direction =
      name === config.metric
        ? config.direction
        : name === config.guardMetric
          ? config.guardDirection
          : config.objectives?.find((goal) => goal.metric === name)?.direction;

    if (!direction || value === undefined || previous === undefined || value === previous) return "";

    return textTones[(direction === "min" ? value < previous : value > previous) ? "emerald" : "rose"];
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
  {#if worker || trial.transferredBytes || trial.reusedBytes}
    <section class="grid min-w-0 grid-cols-1 gap-1">
      {#if worker}<h3 class="font-medium">Worker · {worker}</h3>{/if}
      {#if trial.transferredBytes || trial.reusedBytes}
        <FileTransfer transferred={trial.transferredBytes ?? 0} reused={trial.reusedBytes ?? 0} />
      {/if}
    </section>
  {/if}
  {#if Object.keys(trial.metrics).length || (comparing && Object.keys(parent?.metrics ?? {}).length)}
    <section class="grid min-w-0 grid-cols-1 gap-1">
      <div class="flex flex-wrap items-center justify-between gap-1">
        <h3 class="font-medium">Measurements</h3>
        <span class="flex items-center gap-1 text-xs/5 text-muted tabular-nums"
          ><Icon name="clock" size="sm" />{trial.durationMs.toLocaleString()} ms</span
        >
      </div>
      {#if missed}<p class={["flex items-start gap-1.5 tabular-nums", textTones.amber]}>
          <span class="flex h-lh items-center"><Icon name="exclamation-circle" size="sm" tone="inherit" /></span
          >{missed}
        </p>{/if}
      <div class="overflow-x-auto">
        <table class="w-full text-right text-sm/5 whitespace-nowrap tabular-nums">
          <thead class="text-xs/5 text-muted">
            <tr>
              <th class="text-left font-normal">Metric</th>
              {#if parent}<th class="pl-3 font-normal">{originName(run, parent.index)}</th>{/if}
              <th class="pl-3 font-normal">{originName(run, trial.index)}</th>
              {#if parent}<th class="pl-3 font-normal">Change</th>{/if}
            </tr>
          </thead>
          <tbody>
            {#each names as name (name)}
              {@const value = trial.metrics[name]}
              {@const before = parent?.metrics[name]}
              <tr class="border-t border-divider">
                <th scope="row" class="max-w-48 min-w-16 py-1 text-left font-normal whitespace-normal text-muted"
                  >{name}</th
                >
                {#if parent}<td class="pl-3 text-muted">{score(before)}</td>{/if}
                <td class="pl-3 font-medium">{score(value)}</td>
                {#if parent}<td class={["pl-3", tone(name)]}>{change(value, before) || "—"}</td>{/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
  {#if comparing && parent && (parent.samples?.length || parent.pruned)}
    <TrialSamples {run} trial={parent} comparing />
  {/if}
  {#if trial.samples?.length || trial.pruned}
    <TrialSamples {run} {trial} {comparing} />
  {/if}
  {#if trial.files?.length || parent?.files?.length}
    <TrialFiles {run} {trial} {parent} />
  {/if}
  {#if !edits}
    <p>Could not read the parameters. Check the research thread.</p>
  {:else if trial.index || comparing || edits.length}
    <section class="grid grid-cols-1 gap-1">
      <h3 class="font-medium">{parent ? "Parameter changes" : "Parameters"}</h3>
      {#if comparing && parent && edits.length}
        <table class="w-full table-fixed text-left text-sm/5">
          <thead class="text-xs/5 text-muted">
            <tr>
              <th class="w-[30%] font-normal">Parameter</th>
              <th class="font-normal">{originName(run, parent.index)}</th>
              <th class="font-normal">{originName(run, trial.index)}</th>
            </tr>
          </thead>
          <tbody>
            {#each parameters ?? [] as parameter (parameter.name)}
              {#if parameter.changed}
                <tr class="border-t border-divider align-top">
                  <th scope="row" class="py-2 pr-2 font-normal text-muted">{parameter.name}</th>
                  <td class="py-2 pr-2 whitespace-pre-wrap">{parameter.previous ?? "Default"}</td>
                  <td class="py-2 whitespace-pre-wrap">{parameter.value ?? "Default"}</td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
      {:else if edits.length}
        <Values items={edits} code class="text-sm/5" />
      {:else}
        <p class="text-muted">
          {comparing
            ? "Both rounds use the same parameters."
            : parent
              ? "No changes from the starting point."
              : baselineLabel(run)}
        </p>
      {/if}
      {#if inherited?.length}
        <Disclosure summaryClass="text-sm/5 text-muted">
          {#snippet summary()}Unchanged parameters ({inherited.length}){/snippet}
          <Values items={inherited} code class="pt-2 text-sm/5" />
        </Disclosure>
      {/if}
    </section>
  {/if}
</div>
