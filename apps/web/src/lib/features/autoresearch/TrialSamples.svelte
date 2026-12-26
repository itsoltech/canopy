<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName, score } from "@canopy/ui/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";

  let {
    run,
    trial,
    comparing,
    class: className,
  }: { run: ResearchRun; trial: ResearchTrial; comparing: boolean; class?: ClassValue } = $props();

  const samples = $derived(trial.samples ?? []);

  const metrics = $derived(
    [...new Set([run.config.metric, ...samples.flatMap((sample) => Object.keys(sample.metrics))])].filter(Boolean),
  );

  const stage = $derived(samples.at(-1)?.stage);
  const cutoff = $derived(run.config.stages?.find((item) => item.name === stage)?.threshold);
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1 text-sm/5 tabular-nums", className]}>
  {#if trial.pruned}
    <p class={textTones.amber}>
      {originName(run, trial.index)} stopped early{stage ? " after " + stage : ""}.
      {#if cutoff !== undefined}
        The next stage needs {run.config.metric} {run.config.direction === "min" ? "≤" : "≥"} {score(cutoff)}.
      {/if}
    </p>
  {/if}
  {#if samples.length}
    <Disclosure class="min-w-0" summaryClass="py-1 font-medium">
      {#snippet summary()}
        {#if comparing}{originName(run, trial.index)} ·
        {/if}Stage samples ({samples.length.toLocaleString()})
      {/snippet}
      <div class="max-h-80 overflow-auto overscroll-contain">
        <table class="w-full text-right whitespace-nowrap">
          <thead class="sticky top-0 bg-surface text-xs/5 text-muted">
            <tr>
              <th class="pr-3 text-left font-medium">Stage</th>
              <th class="font-medium">Repeat</th>
              {#each metrics as name (name)}<th class="pl-4 font-medium">{name}</th>{/each}
              <th class="pl-4 font-medium">Seed</th>
              <th class="pl-4 font-medium">Time (ms)</th>
            </tr>
          </thead>
          <tbody>
            {#each samples as sample}
              <tr class="border-t border-divider">
                <th scope="row" class="py-1 pr-3 text-left font-normal">{sample.stage}</th>
                <td>{(sample.repetition + 1).toLocaleString()}</td>
                {#each metrics as name (name)}<td class="pl-4">{score(sample.metrics[name])}</td>{/each}
                <td class="pl-4 text-muted">{sample.seed.toLocaleString()}</td>
                <td class="pl-4">{sample.durationMs.toLocaleString()}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </Disclosure>
  {/if}
</div>
