<script lang="ts">
  import { documentTarget, maxResearchRounds } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let {
    setup,
    preview = false,
    class: className,
  }: { setup: RunSetup; preview?: boolean; class?: ClassValue } = $props();

  const target = $derived(documentTarget({ mode: setup.mode, instructions: setup.advanced.instructions }));
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3", preview ? "pt-2" : "border-t border-divider pt-4", className]}>
  <div>
    {#if !preview}<h2 class="font-medium">When to stop</h2>{/if}
    <p class="text-sm/5 text-pretty text-muted">
      {#if setup.measured}
        Canopy measures the baseline, then tests one proposal per round.
      {:else if target}
        Each round can cover several items. A second agent checks each one.
      {:else}
        Each round covers one hypothesis and an independent review.
      {/if}
      {#if preview}
        The agent can suggest lower limits. Only you can raise them.
      {:else}
        Canopy checks limits between steps and stops at the first one it reaches.
      {/if}
    </p>
  </div>
  <div class="grid min-w-0 grid-cols-1 items-start gap-3 @sm:grid-cols-3">
    <Field label="Rounds" error={setup.limitErrors.rounds}>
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
    <Field label="Time limit (min)" error={setup.limitErrors.maxMinutes}>
      <Input type="number" name="maxMinutes" placeholder="No limit" steppers={false} bind:value={setup.maxMinutes} />
    </Field>
    <Field label="Model budget (USD)" error={setup.limitErrors.budgetUsd}>
      <Input type="number" name="budgetUsd" placeholder="No limit" steppers={false} bind:value={setup.budgetUsd} />
    </Field>
  </div>
  <Checkbox name="unlimited" label="Run without a round limit" bind:checked={setup.unlimited} />
  {#if setup.unlimited && !setup.budgetUsd && !setup.maxMinutes && !setup.stopOnExhaustion && !(setup.measured && (setup.target != null || setup.patience))}
    <p role="status" class="text-sm/5 text-amber-800 dark:text-amber-300">
      This run could continue indefinitely. Set a time limit or model budget to cap it.
    </p>
  {/if}
  {#if setup.measured}
    <div class="grid min-w-0 grid-cols-1 items-start gap-3 @sm:grid-cols-2">
      <Field
        label="Target for the main metric"
        description={setup.direction === "min"
          ? "Stop when an eligible result reaches this value or lower."
          : "Stop when an eligible result reaches this value or higher."}
        error={setup.limitErrors.target}
      >
        <Input type="number" name="target" placeholder="No target" steppers={false} bind:value={setup.target} />
      </Field>
      <Field
        label="Rounds without improvement"
        description="Stop after this many rounds without a new best eligible result."
        error={setup.limitErrors.patience}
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
  {#if setup.budgetUsd != null}
    <p class="text-sm/5 text-pretty text-muted">
      The budget covers reported or estimated model costs only. One turn can exceed it. Canopy stops a budgeted run if
      it can’t determine the cost.
    </p>
  {/if}
</section>
