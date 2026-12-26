<script lang="ts">
  import { dockerHostLabel, fullRun } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import PoolDetails from "#lib/features/workers/pools/PoolDetails.svelte";
  import { cost, hourlyRate, poolInfrastructure } from "#lib/features/workers/pools/pools.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let { setup, class: className }: { setup: RunSetup; class?: ClassValue } = $props();

  const fields = $derived(setup.fleet);
  const pool = $derived(setup.pool);
  const snapshot = $derived(setup.pools.value);
  const limit = $derived(7 - fields.workspaceIds.length);
  const slots = $derived(Math.min(limit, pool?.policy?.maxRunning ?? limit));

  function select(id: string) {
    fields.poolId = id;
    fields.count = "1";
    fields.maxCostUsd = "";
    setup.limitParallelism();
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-2", className]}>
  {#if setup.onDemand && setup.pools.error}
    <Alert tone="error">
      Could not load worker pools. Check the connection and try again.
      <Button size="sm" onclick={() => setup.pools.reload()}>Retry</Button>
    </Alert>
  {:else if setup.onDemand && !snapshot}
    <p role="status" class="text-sm/5 text-muted">Loading worker pools…</p>
  {:else if setup.onDemand && snapshot && setup.availablePools.length}
    <Field
      label="Worker pool"
      description={limit
        ? "Pool workers need a permanent primary worker with Git HEAD at the validated commit."
        : "Remove an additional worker to make room for a pool worker."}
    >
      <Select
        name="pool"
        placeholder="Unavailable pool"
        value={fields.poolId}
        disabled={!limit && !fields.poolId}
        onchange={select}
        options={[
          { value: "", label: "No pool workers" },
          ...setup.availablePools.map((entry) => ({
            value: entry.id,
            label: entry.name,
            tooltip: entry.name,
            description: [poolInfrastructure(entry), hourlyRate(entry)].join(" · "),
          })),
        ]}
      />
    </Field>
    {#if pool}
      <PoolDetails {pool} dockerHost={dockerHostLabel(pool, snapshot.dockerWorkers)} />
      <div class="grid min-w-0 grid-cols-1 items-start gap-3 @xs:grid-cols-2">
        <Field
          label="Pool workers"
          error={Number(fields.count) > slots ? "Choose fewer workers or another pool." : undefined}
        >
          <Select
            name="poolCount"
            options={Array.from({ length: slots }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
            bind:value={fields.count}
            onchange={() => setup.limitParallelism()}
          />
        </Field>
        <Field label="Pool cost limit (USD)" description="Cover the full time limit for every requested worker.">
          <Input name="maxCostUsd" inputmode="decimal" bind:value={fields.maxCostUsd} />
        </Field>
      </div>
      {#if pool.hourlyUsd}
        <p class="text-sm/5 text-muted tabular-nums">
          Estimated cost for {pool.ttlMinutes.toLocaleString()} min ·
          <strong class="font-medium text-ink">{cost(fullRun(pool) * Number(fields.count))}</strong>
        </p>
      {:else}
        <p class="text-sm/5 text-muted">This pool has no hourly estimate. Check the provider’s rates.</p>
      {/if}
    {/if}
  {:else if setup.onDemand}
    <p class="text-sm/5 text-muted">
      No pools available for this project. <TextLink href="/settings/workers#topic-pools">Manage worker pools</TextLink>
    </p>
  {/if}
  {#if fields.poolId && (!setup.onDemand || setup.pools.error || (snapshot && !pool))}
    <div><Button size="sm" onclick={() => select("")}>Remove pool</Button></div>
  {/if}
</div>
