<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { originName, outcome } from "@canopy/ui/autoresearch";
  import type { ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import TrialDetails from "./TrialDetails.svelte";
  import TrialResults from "./TrialResults.svelte";
  import TrialEvidence from "./TrialEvidence.svelte";

  let {
    run,
    index,
    pair,
    close,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    pair: readonly [number, number];
    close: () => void;
    class?: ClassValue;
  } = $props();

  let open = $state(true);
  let from = $state(untrack(() => pair[0]));
  let to = $state(untrack(() => pair[1]));
  let shown = $state.raw(untrack(() => pair));
  let submitted = $state(false);
  const measured = $derived(run.config.mode === "measure");
  const reference = $derived(index.byId.get(shown[0]));
  const trial = $derived(index.byId.get(shown[1]));

  function issue(id: number) {
    if (!submitted) return;

    if (!index.byId.has(id) || (!measured && !id)) return "Enter a round from this run.";

    if (from === to) return "Choose two different rounds.";
  }

  function apply(event: SubmitEvent) {
    event.preventDefault();
    submitted = true;

    if (!issue(from) && !issue(to)) shown = [from, to];
  }
</script>

{#snippet summary(t: ResearchTrial)}
  {@const result = outcome(run, t)}
  <div class="grid min-w-0 grid-cols-1 content-start gap-1">
    <div class="flex flex-wrap items-center gap-2 font-medium">
      {originName(run, t.index)}
      {#if result.label !== originName(run, t.index)}<Badge tone={result.tone}>{result.label}</Badge>{/if}
    </div>
    <p class="whitespace-pre-line">{t.index ? t.hypothesis : baselineLabel(run)}</p>
    {#if t.strategy}<p class="text-muted">Strategy · {t.strategy}</p>{/if}
    {#if t.prediction}<p class="whitespace-pre-line text-muted">Prediction · {t.prediction}</p>{/if}
  </div>
{/snippet}

<Dialog bind:open title="Compare rounds" onexited={close} size="output" stickyHeader class={className}>
  <div class="@container grid min-w-0 grid-cols-1 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
    <form
      class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 @lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]"
      onsubmit={apply}
      novalidate
    >
      <Field label="First round" error={issue(from)} class="row-span-3 grid-rows-subgrid">
        <Input type="number" inputmode="numeric" name="from" steppers={false} bind:value={from} />
      </Field>
      <div class="col-start-2 row-start-2">
        <IconButton
          icon="arrows-right-left"
          label="Swap rounds"
          onclick={() => {
            [from, to] = [to, from];
            if (from === shown[1] && to === shown[0]) shown = [from, to];
          }}
        />
      </div>
      <Field label="Second round" error={issue(to)} class="col-start-3 row-span-3 grid-rows-subgrid">
        <Input type="number" inputmode="numeric" name="to" steppers={false} bind:value={to} />
      </Field>
      <div class="flex justify-end @max-lg:col-span-full @lg:col-start-4 @lg:row-start-2">
        <Button type="submit" variant="primary">Compare</Button>
      </div>
      {#if measured}
        <p class="col-span-full text-sm/5 text-muted">
          Round 0 is the baseline. Change is the second result minus the first.
        </p>
      {/if}
    </form>
    {#if trial && reference}
      <div class="grid grid-cols-1 gap-4 border-t border-divider pt-4 select-text @lg:grid-cols-2">
        {@render summary(reference)}
        {@render summary(trial)}
      </div>
      <TrialDetails id={run.id} {trial} {reference} implementing={run.implementing} class="select-text">
        {#snippet children(detail, other)}
          {#if run.implementing && (detail.decision === "pending" || other?.decision === "pending")}
            <p class="text-muted">The implementer hasn’t finished this proposal.</p>
          {:else if measured}<TrialResults {run} trial={detail} parent={other} comparing />{/if}
          <div class="grid grid-cols-1 gap-4 @lg:grid-cols-2">
            {#each [other, detail] as t}
              {#if t && (t.falsification || t.evidence || t.analysis || t.sources.length || t.review)}
                <div class="grid min-w-0 grid-cols-1 content-start gap-2 border-t border-divider pt-3">
                  <h3 class="font-semibold">{originName(run, t.index)}</h3>
                  {#if t.falsification}
                    <div>
                      <h4 class="font-medium">What would disprove it</h4>
                      <p class="whitespace-pre-line text-muted">{t.falsification}</p>
                    </div>
                  {/if}
                  <TrialEvidence trial={t} {measured} />
                </div>
              {:else}
                <div></div>
              {/if}
            {/each}
          </div>
        {/snippet}
      </TrialDetails>
    {/if}
  </div>
</Dialog>
