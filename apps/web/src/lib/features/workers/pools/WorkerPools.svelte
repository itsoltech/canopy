<script lang="ts">
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { observeActivity } from "#lib/shared/activity.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import LeaseRow from "./LeaseRow.svelte";
  import PoolTailscale from "./PoolTailscale.svelte";
  import PoolActions from "./PoolActions.svelte";
  import PoolWizard from "./wizard/PoolWizard.svelte";
  import { supportsConfiguration } from "./configuration.ts";
  import PolicyDialog from "./PolicyDialog.svelte";
  import PoolSetup from "./PoolSetup.svelte";
  import PoolSummary from "./PoolSummary.svelte";
  import ProjectGitButton from "./ProjectGitButton.svelte";
  import PoolError from "./PoolError.svelte";
  import { supportsPools } from "./pools.ts";
  import { poolSnapshot } from "./snapshot.svelte.ts";

  import type { NetworkAccessState } from "#lib/features/network/network-access.svelte.ts";

  let { network, class: className }: { network: NetworkAccessState; class?: ClassValue } = $props();
  const capabilities = useGatewayCapabilities();
  const supported = $derived(supportsPools(capabilities?.methods));
  const configurable = $derived(supportsConfiguration(capabilities?.methods));
  let wizard = $state.raw<{ initial?: ui.WorkerPool }>();
  let watching = $state(false);
  let editing = $state.raw<{ pool: ui.WorkerPool; policy: ui.WorkerPoolPolicy }>();

  const pools = poolSnapshot(() => watching && supported, 5000);

  const snapshot = $derived(pools.value);
  const leases = $derived(snapshot?.leases ?? []);
  const poolsById = $derived(new Map(snapshot?.pools.map((pool) => [pool.id, pool])));

  const active = $derived(
    Map.groupBy(
      leases.filter((lease) => !["failed", "missing", "deleted"].includes(lease.state)),
      (lease) => lease.poolId,
    ),
  );

  const tests = $derived(
    Map.groupBy(
      leases.filter((lease) => lease.trial),
      (lease) => lease.poolId,
    ),
  );

  let workerList = $state<HTMLDivElement>();
  let filter = $state("");
  const selected = $derived(poolsById.get(filter));
  const visible = $derived(leases.filter((lease) => !lease.trial && (!selected || lease.poolId === selected.id)));
  const current = $derived(visible.filter((lease) => lease.state !== "deleted"));
  const deleted = $derived(visible.filter((lease) => lease.state === "deleted"));

  async function viewWorkers(poolId = "") {
    filter = poolId;
    await tick();
    workerList?.scrollIntoView({ block: "start" });
    workerList?.focus({ preventScroll: true });
  }

  function changed(lease: ui.WorkerPoolLease) {
    if (!snapshot) return;
    const previous = snapshot.leases.find((row) => row.id === lease.id);

    if (previous && previous.updatedMs > lease.updatedMs) return;

    // Management replies omit usage. Keep the latest estimate until the snapshot refreshes.
    const updated = previous ? { ...lease, costUsd: previous.costUsd } : lease;
    pools.reload({ ...snapshot, leases: [updated, ...snapshot.leases.filter((row) => row.id !== lease.id)] });
  }
</script>

<div
  class={["settings-stack @container", className]}
  {@attach (element) => observeActivity(element, (visible) => (watching = visible))}
>
  {#if !supported && capabilities?.negotiated}
    <SettingsGroup
      ><SettingsRow
        title="Worker pools unavailable"
        description="Update Canopy on the gateway to use worker pools."
      /></SettingsGroup
    >
  {:else if !supported && capabilities?.state === "unavailable"}
    <SettingsGroup
      ><SettingsRow
        title="Can’t reach the gateway"
        description="Check the connection to load worker pools."
      /></SettingsGroup
    >
  {:else if !snapshot && !pools.error}
    <p role="status" class="px-1 text-base/6 text-muted sm:text-sm/6">Loading worker pools…</p>
  {/if}
  {#if pools.error}
    <PoolError title="Could not load worker pools" detail={pools.error} retry={() => pools.reload()} />
  {/if}
  {#if snapshot && supported}
    <SettingsGroup
      title="Worker pools"
      description={snapshot.pools.length ? "Choose a pool from the worker menu in a new thread." : undefined}
    >
      {#snippet actions()}
        <div class="flex max-w-[calc(100cqw-0.5rem)] flex-wrap items-center gap-2">
          <ProjectGitButton />
          {#if configurable && snapshot.adapters.includes("pool-tailscale")}
            <PoolTailscale
              revision={snapshot.connectionDefaults?.tailscaleRevision ?? ""}
              onsaved={(next) => pools.reload(next)}
            />
          {/if}
          {#if configurable}
            <Button icon="plus" variant="primary" onclick={() => (wizard = {})}>Add worker pool</Button>
          {:else}
            <PoolSetup />
          {/if}
        </div>
      {/snippet}
      {#each snapshot.pools as pool (pool.id)}
        {@const policy = pool.policy}
        {@const managed = configurable && pool.managed}
        {@const occupied = active.get(pool.id) ?? []}
        {@const locked = occupied.length > 0}
        <!-- Show every cancellable test, including those started in other windows. -->
        {@const runningTests = occupied.filter((lease) => lease.trial)}
        {@const trials = runningTests.length ? runningTests : (tests.get(pool.id)?.slice(0, 1) ?? [])}
        {@const editPolicy = () => {
          if (policy) editing = { pool, policy };
        }}
        <div
          class="grid min-w-0 gap-1 px-(--settings-row-x) py-(--settings-row-y) text-base/6 wrap-anywhere sm:text-sm/6"
        >
          <PoolSummary {pool} {snapshot} active={occupied} operator={configurable && !pool.managed}>
            {#snippet actions()}
              <Button size="sm" variant="text" onclick={() => void viewWorkers(pool.id)}
                >View workers<span class="sr-only"> in {pool.name}</span></Button
              >
              {#if managed}
                <PoolActions
                  {pool}
                  workers={snapshot.dockerWorkers}
                  {locked}
                  testing={!!runningTests.length}
                  onpolicy={editPolicy}
                  onedit={() => (wizard = { initial: pool })}
                  ondeleted={(next) => pools.reload(next)}
                  ontested={changed}
                />
              {:else if policy}
                <Button size="sm" onclick={editPolicy}>Edit policy<span class="sr-only"> for {pool.name}</span></Button>
              {/if}
            {/snippet}
          </PoolSummary>
          {#if managed && locked}
            <p class="text-sm/5 text-muted">
              To edit or delete this pool,
              {#if policy?.enabled && policy.minReady}set standby to 0 in “Edit policy”,{/if}
              finish pending requests and remove all workers.
            </p>
          {/if}
          {#each trials as lease (lease.id)}
            <LeaseRow {lease} {pool} workers={snapshot.dockerWorkers} onchange={changed} />
          {/each}
        </div>
      {:else}
        <SettingsRow title="No worker pools yet">
          <p class="text-sm/5 wrap-anywhere text-muted">
            {#if configurable}
              Add a pool to start workers on demand. New pools stay disabled until you enable them.
            {:else}
              Ask the gateway operator to add a template, then enable the pool here.
            {/if}
          </p>
        </SettingsRow>
      {/each}
    </SettingsGroup>
    {#if configurable}
      <div class="flex flex-wrap items-center justify-between gap-2 px-1 text-sm/5 text-muted">
        <p>Gateway operators can also set up pools with JSON templates.</p>
        <PoolSetup automaticBoat={snapshot.adapters.includes("boat-fork")} />
      </div>
    {/if}
    {#if snapshot.pools.length || current.length || deleted.length}
      {@const workerTitle = selected ? `Workers in “${selected.name}”` : "On-demand workers"}
      <div
        bind:this={workerList}
        role="group"
        aria-label={workerTitle}
        tabindex="-1"
        class="min-w-0 scroll-mt-4 rounded-lg focus-ring"
      >
        <SettingsGroup title={workerTitle} class="wrap-anywhere">
          {#snippet actions()}
            {#if selected}
              <Button size="sm" onclick={() => void viewWorkers()}>View all workers</Button>
            {/if}
          {/snippet}
          {#each current as lease (lease.id)}
            <LeaseRow
              {lease}
              bots={snapshot.automationBots}
              workers={snapshot.dockerWorkers}
              pool={poolsById.get(lease.poolId)}
              onchange={changed}
            />
          {:else}
            <SettingsRow title="No active workers" />
          {/each}
          {#if deleted.length}
            <Disclosure summaryClass="px-4 py-3 text-base/6 font-medium focus-visible:-outline-offset-2 sm:text-sm/6">
              {#snippet summary()}Recently deleted{/snippet}
              {#each deleted as lease (lease.id)}
                <LeaseRow
                  {lease}
                  bots={snapshot.automationBots}
                  pool={poolsById.get(lease.poolId)}
                  onchange={changed}
                />
              {/each}
            </Disclosure>
          {/if}
        </SettingsGroup>
      </div>
    {/if}
  {/if}
</div>

{#if editing && snapshot}
  <PolicyDialog {...editing} {snapshot} onsaved={(next) => pools.reload(next)} onexited={() => (editing = undefined)} />
{/if}

{#if wizard && snapshot}
  <PoolWizard
    {network}
    onrefresh={() => pools.reload()}
    initial={wizard.initial}
    locked={!!wizard.initial && active.has(wizard.initial.id)}
    {snapshot}
    onsaved={(next) => pools.reload(next)}
    onexited={() => (wizard = undefined)}
  />
{/if}
