<script lang="ts">
  import { maxResearchRounds } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let { setup, class: className }: { setup: RunSetup; class?: ClassValue } = $props();
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4", className]}>
  <div>
    <h2 class="font-medium">When to stop</h2>
    <p class="text-sm/5 text-pretty text-muted">
      Canopy checks limits between steps. The first limit reached ends the run.
      {#if setup.measured}
        Canopy measures the baseline, then tests one proposal per round.
      {:else}
        Each round covers one hypothesis and an independent review.
      {/if}
    </p>
  </div>
  <div class="grid min-w-0 grid-cols-1 items-start gap-3 @sm:grid-cols-3">
    <Field label="Rounds" error={setup.errors.rounds}>
      {#if setup.unlimited}
        <Input name="rounds" disabled value="No limit" />
      {:else}
        <Input
          type="number"
          inputmode="numeric"
          name="rounds"
          min={1}
          max={maxResearchRounds}
          steppers={false}
          bind:value={setup.rounds}
        />
      {/if}
    </Field>
    <Field label="Time limit (min)" error={setup.errors.maxMinutes}>
      <Input type="number" name="maxMinutes" placeholder="No limit" steppers={false} bind:value={setup.maxMinutes} />
    </Field>
    <Field label="Model budget (USD)" error={setup.errors.budgetUsd}>
      <Input type="number" name="budgetUsd" placeholder="No limit" steppers={false} bind:value={setup.budgetUsd} />
    </Field>
  </div>
  <Checkbox
    name="unlimited"
    label="Run without a round limit"
    description="Set a time limit or budget to prevent the run from continuing indefinitely."
    bind:checked={setup.unlimited}
  />
  {#if setup.measured}
    <div class="grid min-w-0 grid-cols-1 items-start gap-3 @sm:grid-cols-2">
      <Field
        label="Target for the main metric"
        description={setup.direction === "min"
          ? "Stop when an eligible result reaches this value or lower."
          : "Stop when an eligible result reaches this value or higher."}
        error={setup.errors.target}
      >
        <Input type="number" name="target" placeholder="No target" steppers={false} bind:value={setup.target} />
      </Field>
      <Field
        label="Rounds without improvement"
        description="Stop after this many rounds without a new best eligible result."
        error={setup.errors.patience}
      >
        <Input
          type="number"
          inputmode="numeric"
          name="patience"
          placeholder="No limit"
          steppers={false}
          bind:value={setup.patience}
        />
      </Field>
    </div>
  {/if}
  <Checkbox
    name="stopOnExhaustion"
    label="Let the agent stop when it runs out of hypotheses"
    bind:checked={setup.stopOnExhaustion}
  />
  <p class="text-sm/5 text-pretty text-muted">
    The budget covers reported or estimated model costs only. One turn can exceed it. Canopy stops a budgeted run if it
    can’t determine the cost.
  </p>
</section>
