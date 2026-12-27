<script lang="ts">
  import {
    connectionMissing,
    automaticCloud,
    cloudConnectionLabel,
    configurationInfrastructure,
    automationForSave,
    dockerDraftLabel,
    fullRun,
  } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import AutomationSummary from "../AutomationSummary.svelte";
  import PoolDetails from "../PoolDetails.svelte";
  import BoatPreparation from "../BoatPreparation.svelte";
  import { automaticBoat, cost } from "../pools.ts";

  let {
    config,
    allProjects,
    bots,
    workers,
    removingCredentials,
    tailscale,
    removeBoatMachine,
    class: className,
  }: {
    config: ui.PoolConfiguration;
    allProjects: boolean;
    bots: ui.PoolBot[];
    workers: ui.PoolDockerWorker[];
    removingCredentials: boolean;
    tailscale: boolean;
    removeBoatMachine: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const pool = $derived(config.pool);
  const policy = $derived(pool?.policy);
  const infrastructure = $derived(configurationInfrastructure(config));
  const removingToken = $derived(config.credentials["sessionToken"] === "");

  const projects = $derived(
    allProjects
      ? "All current and future projects"
      : pool?.projectIds.map((id) => overview.project(id)?.name ?? id).join(", "),
  );
</script>

{#if pool && policy}
  <div class={["grid min-w-0 grid-cols-1 gap-4 wrap-anywhere", className]}>
    <div>
      <p class="font-medium">
        {pool.name} <span class="font-normal text-muted">· {pool.id}</span>
        {#if policy.enabled}
          · Enabled{/if}
      </p>
      <PoolDetails {pool} dockerHost={dockerDraftLabel(config, workers)} />
    </div>
    <dl
      class="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)] [&>dt]:text-muted max-sm:[&>dt:not(:first-child)]:mt-2"
    >
      {#each infrastructure?.settings ?? [] as field (field.key)}
        <dt>{field.label}</dt>
        <dd class="select-text">{config.settings[field.key]}</dd>
      {/each}
      {#if config.infrastructure === "docker" && config.settings["hostFingerprint"]}
        <dt>SSH host fingerprint</dt>
        <dd class="select-text">{config.settings["hostFingerprint"]}</dd>
      {/if}
      {#if removingCredentials}
        <dt>Docker credentials</dt>
        <dd>Remove on save</dd>
      {/if}
      {#if removingToken}
        <dt>Session token</dt>
        <dd>Remove on save</dd>
      {/if}
      {#if automaticCloud(pool)}
        <dt>Gateway connection</dt>
        <dd>{cloudConnectionLabel}</dd>
      {:else}
        <dt>{tailscale ? "Gateway over Tailscale" : "Gateway"}</dt>
        <dd class="select-text">{config.gatewayUrl || "Set up later"}</dd>
        {#if config.fingerprint.trim()}<dt>Gateway fingerprint</dt>
          <dd class="select-text">{config.fingerprint}</dd>{/if}
      {/if}
      <dt>Projects</dt>
      <dd>{projects}</dd>
      <dt>Automation</dt>
      <dd>
        {#if pool.allowAutomation}
          <AutomationSummary
            hourlyUsd={pool.hourlyUsd}
            automation={automationForSave(policy.automation, true)}
            {bots}
          />
        {:else}
          Off
        {/if}
      </dd>
      <dt>Workers</dt>
      <dd>{policy.maxRunning.toLocaleString()} max · {policy.minReady.toLocaleString()} on standby</dd>
      <dt>When idle</dt>
      <dd>
        {policy.lifecycle === "ephemeral" ? "Transfer work back" : "Stop"} after {policy.idleMinutes.toLocaleString()} min
      </dd>
      <dt>Retention</dt>
      <dd>
        {policy.retentionDays.toLocaleString()}
        {policy.retentionDays === 1 ? "day" : "days"} for stopped workers
      </dd>
      {#if pool.hourlyUsd > 0}
        <dt>Estimated cost</dt>
        <dd class="tabular-nums">{cost(fullRun(pool))} per full run</dd>
      {/if}
      <dt>Monthly budget</dt>
      <dd class="tabular-nums">
        {policy.monthlyUsd ? cost(policy.monthlyUsd) : "No limit"}
        {#if !pool.hourlyUsd}
          <p class="text-sm/5 text-muted">At an hourly rate of 0, budgets can’t limit worker costs.</p>
        {/if}
      </dd>
    </dl>
    {#if removeBoatMachine}
      <p class="text-muted">
        Saving changes removes the prepared Boat machine. To change only the limits, use “Edit policy”.
      </p>
    {/if}
    {#if automaticBoat(pool)}<BoatPreparation />{/if}
    {#if connectionMissing(config)}
      <p class="text-muted">
        The pool stays disabled. Choose “Edit pool” to finish the connection before testing or enabling it.
      </p>
    {:else if !policy.enabled}
      <p class="text-muted">
        The pool stays disabled. “Test worker” can incur charges. Use “Edit policy” to enable the pool.
      </p>
    {/if}
  </div>
{/if}
