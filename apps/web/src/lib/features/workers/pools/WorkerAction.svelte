<script lang="ts">
  import { dockerHostLabel, fullRun } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import PoolError from "./PoolError.svelte";
  import DockerHostSummary from "./DockerHostSummary.svelte";
  import { cost, manageWorker, type PoolAction } from "./pools.ts";

  let {
    lease,
    pool,
    workers = [],
    name,
    action,
    onchange,
    class: className,
  }: {
    lease: ui.WorkerPoolLease;
    pool?: ui.WorkerPool | undefined;
    workers?: ui.PoolDockerWorker[];
    name: string;
    action: PoolAction;
    onchange: (lease: ui.WorkerPoolLease) => void;
    class?: ClassValue;
  } = $props();

  const labels = $derived({
    stop: "Stop worker",
    resume: "Resume worker",
    cancel: lease.trial ? "Cancel test" : "Cancel request",
    delete: "Delete worker",
  });

  const blocked = $derived(action === "resume" && !pool?.policy?.enabled);
  let open = $state(false);
  let busy = $state(false);
  let error = $state("");

  async function submit() {
    if (busy || blocked) return;
    busy = true;
    error = "";

    try {
      const updated = await manageWorker(lease.id, action);
      open = false;
      onchange(updated);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not reach the gateway.";
    } finally {
      busy = false;
    }
  }
</script>

<Button
  size="sm"
  disabled={blocked}
  class={className}
  onclick={() => {
    error = "";
    open = true;
  }}>{labels[action]}</Button
>
<Dialog bind:open title={`${labels[action]}?`} description={name} dismissible={!busy}>
  {#if action === "resume" && pool}<DockerHostSummary label={dockerHostLabel(pool, workers)} class="mb-3" />{/if}
  <p class="text-base/6 sm:text-sm/6">
    {#if action === "delete" && lease.state === "warm"}
      This permanently deletes the standby worker. The pool can start a replacement.
    {:else if action === "delete"}
      Canopy permanently deletes this worker and its workspace. Transfer your work back first. The source workspace
      stays unchanged.
    {:else if action === "stop"}
      Canopy stops the worker and keeps its workspace. Resume the worker to recover your files.
    {:else if blocked}
      The pool is unavailable. Check its settings before resuming.
    {:else if action === "resume"}
      Canopy restarts the worker with its saved workspace.
      {#if pool?.hourlyUsd}
        It reserves the estimated cost of a full run.
      {:else}
        Without an hourly rate, the budget can’t limit worker costs.
      {/if}
    {:else if lease.trial}
      Canopy stops the test and deletes the worker. Charges may still apply.
    {:else}
      Canopy stops preparing this worker. The source workspace stays unchanged. You can request another worker.
    {/if}
  </p>
  {#if action === "resume" && !blocked && pool}
    {@const policyLimit = pool.policy?.automation?.maxTaskUsd ?? 0}
    {@const limit = policyLimit > 0 ? policyLimit : lease.maxTaskUsd}
    <dl
      class="mt-4 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-base/6 tabular-nums sm:text-sm/6 [&>dd]:text-right [&>dd]:font-medium [&>dt]:text-muted"
    >
      {#if lease.costUsd || pool.hourlyUsd}
        <dt>Estimated cost so far</dt>
        <dd>{cost(lease.costUsd)}</dd>
      {/if}
      <dt>Full run ({pool.ttlMinutes.toLocaleString()} min)</dt>
      <dd>{pool.hourlyUsd ? cost(fullRun(pool)) : "No estimate"}</dd>
      {#if lease.automationKind}
        <dt>{limit && !pool.hourlyUsd ? "Inactive task limit" : "Task limit after resuming"}</dt>
        <dd>{limit ? cost(limit) : "No limit"}</dd>
      {/if}
    </dl>
    {#if lease.automationKind && limit && pool.hourlyUsd}
      <p class="mt-3 text-sm/5 text-muted">
        {#if limit !== lease.maxTaskUsd}
          {lease.maxTaskUsd
            ? `The previous limit was ${cost(lease.maxTaskUsd)}.`
            : "This task previously had no limit."}
        {/if}
        Earlier runs count toward the task limit.
      </p>
    {/if}
  {/if}
  {#if error}<PoolError
      class="mt-4"
      title="Could not update the worker. Check its status and try again."
      detail={lease.trial ? "" : error}
    />{/if}
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={busy} onclick={() => (open = false)}
        >{lease.trial ? "Keep testing" : action === "cancel" ? "Keep request" : "Cancel"}</Button
      >
      <Button
        variant={action === "resume" ? "primary" : "danger"}
        disabled={blocked}
        loading={busy}
        onclick={() => void submit()}>{labels[action]}</Button
      >
    </DialogActions>
  {/snippet}
</Dialog>
