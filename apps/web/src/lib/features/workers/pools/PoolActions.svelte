<script lang="ts">
  import { dockerHostLabel } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { configurationError, deleteConfiguration, testWorker } from "./configuration.ts";
  import DockerHostSummary from "./DockerHostSummary.svelte";
  import BoatPreparation from "./BoatPreparation.svelte";
  import { automaticBoat, cost } from "./pools.ts";
  import PoolError from "./PoolError.svelte";

  let {
    pool,
    workers,
    locked,
    testing,
    onedit,
    onpolicy,
    ondeleted,
    ontested,
    class: className,
  }: {
    pool: ui.WorkerPool;
    workers: ui.PoolDockerWorker[];
    locked: boolean;
    testing: boolean;
    onedit: () => void;
    onpolicy: () => void;
    ondeleted: (snapshot: ui.WorkerPoolsSnapshot) => void;
    ontested: (lease: ui.WorkerPoolLease) => void;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  let busy = $state(false);
  let confirmed = $state(false);
  let error = $state("");
  let target = $state.raw<ui.WorkerPool>();
  let requestId = $state("");
  const label = $derived(`Actions for ${pool.name}`);
  const test = $derived(!!requestId);
  const stale = $derived(target?.revision !== pool.revision);

  function show(trial: boolean) {
    requestId = trial ? crypto.randomUUID() : "";
    target = pool;
    confirmed = false;
    error = "";
    open = true;
  }

  async function submit() {
    if (!target || busy || stale || (test ? !confirmed || testing : locked)) return;
    busy = true;
    error = "";

    try {
      if (test) ontested(await testWorker(target, requestId));
      else ondeleted(await deleteConfiguration(target));
      open = false;
    } catch (cause) {
      error = configurationError(
        cause,
        test
          ? "Could not start the test. Check the worker limit, budget and agent profile."
          : "Could not delete the pool. Check for active or stopped workers and try again.",
      );
    } finally {
      busy = false;
    }
  }
</script>

<div class={["flex items-center gap-1", className]}>
  <Button size="sm" disabled={locked} onclick={onedit}>Edit pool<span class="sr-only"> {pool.name}</span></Button>
  <DropdownMenu {label} placement="bottom-end">
    {#snippet trigger(props)}
      <IconButton icon="ellipsis-horizontal" size="sm" {label} {...props} />
    {/snippet}
    {#if pool.policy}
      <MenuItem
        onselect={onpolicy}
        description={!pool.policy.enabled && !pool.connectionIncomplete
          ? "Enable the pool or change limits"
          : undefined}>Edit policy</MenuItem
      >
    {/if}
    <MenuItem disabled={testing || pool.connectionIncomplete} onselect={() => show(true)}>Test worker</MenuItem>
    <MenuItem danger disabled={locked} onselect={() => show(false)}>Delete pool</MenuItem>
  </DropdownMenu>
</div>
{#if target}
  <Dialog
    bind:open
    title={test ? "Test worker?" : "Delete pool?"}
    description={target.name}
    dismissible={!busy}
    onexited={() => (target = undefined)}
  >
    <div class="grid min-w-0 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
      <DockerHostSummary label={dockerHostLabel(target, workers)} />
      {#if test}
        <p>
          Canopy starts an isolated worker without project files. The worker receives the “{target.profileId}” profile,
          including its endpoint key and secrets. Canopy checks the connection and profile, then deletes the worker.
        </p>
        <p class="text-muted">
          {#if target.hourlyUsd}
            A full run costs an estimated {cost((target.hourlyUsd * target.ttlMinutes) / 60)}.
            {#if target.policy?.monthlyUsd}The test counts toward the monthly budget.{/if}
          {:else}
            No hourly estimate. The budget can’t limit worker costs. Check the actual cost before testing.
          {/if}
          {#if !target.policy?.enabled}The test uses a worker slot even when the pool is disabled.{/if}
        </p>
        {#if automaticBoat(target)}<BoatPreparation trial />{/if}
        <Checkbox
          name="confirmTest"
          label="I understand this test can incur charges."
          disabled={busy}
          bind:checked={confirmed}
        />
      {:else}
        <p>
          Canopy permanently deletes this pool’s settings and saved credentials.
          {#if automaticBoat(target)}
            Canopy also deletes the private Boat machine it prepared. Your original project files stay in place.
          {:else}
            The original image and project files stay in place.
          {/if}
        </p>
      {/if}
      {#if stale}
        <PoolError title="This pool changed. Close this window and review the pool before trying again." detail="" />
      {:else if open && test && testing}
        <PoolError title="A worker test is running. Wait for it to finish or cancel it first." detail="" />
      {:else if !test && locked}
        <PoolError title="This pool now has workers. Remove them before deleting the pool." detail="" />
      {:else if error}
        <PoolError title={error} detail="" />
      {/if}
    </div>
    {#snippet footer()}
      <DialogActions>
        <Button data-autofocus disabled={busy} onclick={() => (open = false)}>Cancel</Button>
        <Button
          variant={test ? "primary" : "danger"}
          loading={busy}
          disabled={stale || (test ? !confirmed || testing : locked)}
          onclick={() => void submit()}
        >
          {test ? "Test worker" : "Delete pool"}
        </Button>
      </DialogActions>
    {/snippet}
  </Dialog>
{/if}
