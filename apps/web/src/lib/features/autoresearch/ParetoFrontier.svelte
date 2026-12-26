<script lang="ts">
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import { originName, score } from "@canopy/ui/autoresearch";
  import { paretoTrials } from "@canopy/ui/autoresearch-plans";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let {
    run,
    choose,
    class: className,
  }: { run: ResearchRun; choose: (index: number) => void; class?: ClassValue } = $props();

  const frontier = $derived(paretoTrials(run));
  const goals = $derived([run.config, ...(run.config.objectives ?? [])]);
  const limit = 12;
</script>

<Disclosure class={["min-w-0 text-sm/5 tabular-nums", className]} summaryClass="py-1 font-medium">
  {#snippet summary()}Pareto frontier{/snippet}
  {#if frontier.length}
    <div class="grid min-w-0 grid-cols-1 gap-2 py-2">
      <p class="text-muted">
        No other eligible result improves a metric without worsening another.
        {#if frontier.length > limit}Showing the first {limit} of {frontier.length.toLocaleString()} by {run.config
            .metric}.{/if}
      </p>
      <div class="overflow-x-auto">
        <table class="w-full text-right whitespace-nowrap">
          <thead class="text-xs/5 text-muted">
            <tr>
              <th class="pr-3 text-left font-medium">Trial</th>
              {#each goals as goal}
                <th class="pl-4 font-medium">{goal.metric} · {goal.direction === "min" ? "Minimize" : "Maximize"}</th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each frontier.slice(0, limit) as trial (trial.index)}
              <tr class="border-t border-divider">
                <th scope="row" class="py-1 pr-3 text-left font-normal">
                  <Button size="sm" variant="text" onclick={() => choose(trial.index)}
                    >{originName(run, trial.index)}</Button
                  >
                </th>
                {#each goals as goal}<td class="pl-4">{score(trial.metrics[goal.metric])}</td>{/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {:else}
    <p class="py-2 text-muted">No eligible trial has a result for every objective.</p>
  {/if}
</Disclosure>
