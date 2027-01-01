<script lang="ts">
  import { automationOn, dockerHostLabel } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import AutomationSummary from "./AutomationSummary.svelte";
  import DockerHostSummary from "./DockerHostSummary.svelte";
  import PoolDetails from "./PoolDetails.svelte";
  import { automaticBoat, cost, hourlyRate, poolInfrastructure } from "./pools.ts";

  let {
    pool,
    snapshot,
    active,
    operator,
    actions,
    class: className,
  }: {
    pool: ui.WorkerPool;
    snapshot: ui.WorkerPoolsSnapshot;
    active: ui.WorkerPoolLease[];
    operator: boolean;
    actions: Snippet;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  let expanded = $state(false);
  const policy = $derived(pool.policy);
  const host = $derived(dockerHostLabel(pool, snapshot.dockerWorkers));
  const automation = $derived(pool.allowAutomation && automationOn(policy?.automation));

  // Match gateway capacity. Starting, stopping and test workers also occupy slots.
  const running = $derived(active.filter((lease) => !["queued", "stopped"].includes(lease.state)).length);
  const standby = $derived(active.filter((lease) => lease.state === "warm").length);
</script>

<div class={["@container min-w-0", className]}>
  <div class="grid min-w-0 grid-cols-1 items-start gap-x-4 gap-y-1 @xl:grid-cols-[minmax(0,1fr)_auto]">
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 class="min-w-0 font-medium text-ink">{pool.name}</h3>
        <Badge compact tone={policy?.enabled ? "emerald" : "neutral"}>
          {policy?.enabled ? "Enabled" : "Disabled"}
        </Badge>
        {#if operator}<Badge compact>Operator template</Badge>{/if}
      </div>
      {#if pool.connectionIncomplete}
        <p class="text-sm/5 text-muted">Choose “Edit pool” to finish the worker connection.</p>
      {/if}
      {#if host}
        <DockerHostSummary label={host} />
      {:else}
        <p class="text-sm/5 text-muted">{poolInfrastructure(pool)}</p>
      {/if}
    </div>

    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm/5 tabular-nums @xl:col-span-2">
      <div class="flex flex-wrap gap-x-5 gap-y-1">
        <p>
          {running.toLocaleString()}{policy ? " of " + policy.maxRunning.toLocaleString() : ""}
          {(policy?.maxRunning ?? running) === 1 ? "slot" : "slots"} in use
        </p>
        <p>{standby.toLocaleString()} on standby</p>
        <p>{automation ? "Automation allowed" : "Automation off"}</p>
      </div>
      <div class="@xl:text-right">
        {#if pool.hourlyUsd || pool.spentUsd}
          <p>
            {cost(pool.spentUsd)}{policy?.monthlyUsd ? " of " + cost(policy.monthlyUsd) : ""} this month
          </p>
        {/if}
        {#if !pool.hourlyUsd}<p class="text-muted">{hourlyRate(pool)}</p>{/if}
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2 @xl:col-start-2 @xl:row-start-1">
      {@render actions()}
    </div>

    <Disclosure
      bind:open={expanded}
      class="@xl:col-span-2"
      summaryClass="min-h-(--settings-target) w-fit text-sm/5 font-medium text-muted hover:text-ink"
      align="center"
    >
      {#snippet summary()}{expanded ? "Hide details" : "View details"}<span class="sr-only">
          for {pool.name}</span
        >{/snippet}
      <div class="grid min-w-0 gap-2 pb-2 text-sm/5 text-muted">
        <PoolDetails {pool} dockerHost="" />
        {#if automaticBoat(pool)}
          <p>
            Canopy forks workers from a stopped private Boat machine. If it expires, the next request prepares a new
            one.
          </p>
        {/if}
        <p>
          Projects · {pool.projectIds.length
            ? pool.projectIds.map((id) => overview.project(id)?.name ?? id).join(", ")
            : "All current and future projects"}
        </p>
        {#if policy}
          <div class="tabular-nums">
            <p>Standby target · {policy.minReady.toLocaleString()}</p>
            <p>
              After {policy.idleMinutes.toLocaleString()} min idle · {policy.lifecycle === "ephemeral"
                ? "Delete after returning work"
                : "Stop the worker"}
            </p>
            <p>
              Retention period · {policy.retentionDays.toLocaleString()}
              {policy.retentionDays === 1 ? "day" : "days"}
            </p>
            {#if !pool.hourlyUsd}
              {#if !pool.spentUsd && policy.monthlyUsd}<p>Monthly budget · {cost(policy.monthlyUsd)}</p>{/if}
              <p>Without an hourly estimate, the budget can’t limit worker costs.</p>
            {/if}
          </div>
        {/if}
        {#if automation}
          <AutomationSummary
            hourlyUsd={pool.hourlyUsd}
            automation={policy?.automation}
            bots={snapshot.automationBots}
          />
        {/if}
      </div>
    </Disclosure>
  </div>
</div>
