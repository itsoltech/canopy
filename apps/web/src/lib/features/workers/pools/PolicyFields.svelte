<script lang="ts">
  import { policyErrors } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import BudgetNotice from "./BudgetNotice.svelte";

  let {
    draft = $bindable(),
    hourlyUsd,
    class: className,
  }: { draft: ui.WorkerPoolPolicy; hourlyUsd: number; class?: ClassValue } = $props();

  const { maxError, readyError, idleError, retentionError, budgetError } = $derived(policyErrors(draft));
</script>

<div class={["grid min-w-0 gap-4", className]}>
  <div class="grid min-w-0 gap-4 sm:grid-cols-2">
    <Field label="Maximum running workers" error={maxError}>
      <Input name="maxRunning" type="number" min={1} max={100} bind:value={draft.maxRunning} />
    </Field>
    <Field label="Workers on standby" error={readyError}>
      <Input
        name="minReady"
        type="number"
        min={0}
        max={maxError ? 100 : draft.maxRunning}
        bind:value={draft.minReady}
      />
    </Field>
    <Field label="Idle time (minutes)" error={idleError}>
      <Input name="idleMinutes" type="number" min={1} max={1440} bind:value={draft.idleMinutes} />
    </Field>
    <Field label="Retention period (days)" error={retentionError}>
      <Input name="retentionDays" type="number" min={1} max={14} bind:value={draft.retentionDays} />
    </Field>
  </div>
  <p class="text-sm/5 text-muted">
    When retention ends, Canopy can resume workers to return work if the budget allows. If work remains, resume the
    worker and move the thread.
  </p>
  <Field
    label="When idle"
    description={draft.lifecycle === "ephemeral"
      ? "If Canopy can’t return all work, it stops the worker and keeps the workspace."
      : "Resume the worker to recover its workspace."}
  >
    <Select
      name="lifecycle"
      bind:value={draft.lifecycle}
      options={[
        { value: "suspend", label: "Stop the worker" },
        { value: "ephemeral", label: "Delete after transferring work back" },
      ]}
    />
  </Field>
  <Field label="Monthly budget (USD)" description="Enter 0 for no limit." error={budgetError}>
    <Input name="monthlyUsd" type="number" min={0} bind:value={draft.monthlyUsd} />
  </Field>
  {#if hourlyUsd > 0}
    <p class="text-sm/5 text-pretty text-muted">
      Each start reserves the estimated cost of a full run. Actual charges can exceed the budget.
    </p>
  {:else}
    <BudgetNotice />
  {/if}
</div>
