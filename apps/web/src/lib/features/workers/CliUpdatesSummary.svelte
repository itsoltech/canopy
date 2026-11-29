<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import {
    cliCheckTargets,
    cliInstallRequest,
    cliProduct,
    cliProductGroups,
    type CliUpdateRow,
    cliUpdateRows,
    cliVersion,
    methodLabel,
  } from "@canopy/domain/release/cli-updates";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import ActionNote from "./ActionNote.svelte";
  import CliProblem from "./CliProblem.svelte";
  import { cliActions } from "./cli-tools.svelte.ts";
  import { updateCenter, type UpdatesState } from "./updates.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";

  let {
    workers,
    compact = false,
    updates = updateCenter,
  }: { workers: readonly ui.Worker[]; compact?: boolean; updates?: UpdatesState } = $props();

  const cli = cliActions();
  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const checks = $derived(cliCheckTargets(workers, overview?.computers.values() ?? []));
  const rows = $derived(cliUpdateRows(workers));
  const offline = $derived(!!capabilities && capabilities.state !== "ready");
  const unavailable = $derived(offline || capabilities?.supportsMethod("InstallCli") === false);

  const blocked = (worker: ui.Worker) => updates.cliBlocked(worker.id, worker.nodeId);
  const groups = $derived(cliProductGroups(rows, blocked));
  const targets = $derived(groups.flatMap((group) => group.targets));

  const showFleet = $derived(
    targets.length > 1 && (compact || groups.filter((group) => group.targets.length).length > 1),
  );

  const inFlight = (rows: readonly CliUpdateRow[]) => rows.some(({ key }) => cli.pending[key]);

  const updateAll = (rows: readonly CliUpdateRow[]) =>
    Promise.all(rows.map(({ worker, item }) => cli.install(worker, item, true)));
</script>

{#snippet actions()}
  <Button
    size="sm"
    icon="arrow-path"
    loading={cli.pending["check/"]}
    disabled={offline || !checks.length || capabilities?.supportsMethod("CheckCliUpdates") === false}
    aria-label="Check for agent CLI updates"
    onclick={() => void cli.check("", checks)}>{compact ? "Check" : "Check for updates"}</Button
  >
  {#if showFleet}
    <Button size="sm" disabled={unavailable || inFlight(targets)} onclick={() => void updateAll(targets)}
      >Update all CLIs</Button
    >
  {/if}
{/snippet}

{#snippet row({ worker, item, tool, key, label, individualOnly }: CliUpdateRow)}
  {@const provider = providerKeyOf(tool.provider)}
  {@const running = tool.install?.state === "running"}
  <div class={["min-w-0", compact ? "py-2" : "px-4 py-3"]}>
    <div class="flex items-center gap-2">
      {#if provider}<ProviderIcon {provider} agentId={tool.agentId} />{/if}
      <div class="min-w-0 flex-1">
        <p class={["break-anywhere font-medium text-ink", compact ? "text-xs/5" : "text-base/6 sm:text-sm/6"]}>
          {label}
        </p>
        <p class="break-anywhere text-xs/5 text-muted">
          {[
            worker.name,
            cliProduct(tool),
            methodLabel(tool.method),
            targets.length > 1 && individualOnly && "Update individually",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {#if tool.version || item.latest?.version}
          <p class="break-anywhere text-xs/5 text-muted">
            {[
              cliVersion(tool.agentId, tool.version),
              item.updateAvailable && cliVersion(tool.agentId, item.latest?.version ?? ""),
            ]
              .filter(Boolean)
              .join(" → ")}
          </p>
        {/if}
      </div>
      {#if running}
        <span class="text-xs/5 text-muted" role="status">Updating…</span>
      {:else if item.action === "update"}
        <Button
          size="sm"
          loading={cli.pending[key]}
          disabled={unavailable || blocked(worker) || !cliInstallRequest(worker, item)}
          aria-label={`Update ${label} on ${worker.name}`}
          onclick={() => void cli.install(worker, item)}>Update</Button
        >
      {/if}
    </div>
    {#if item.blockedReason || item.managedBy}<p class="break-anywhere text-xs/5 text-muted">
        {item.blockedReason || `Managed by ${item.managedBy}.`}
      </p>{/if}
    <CliProblem
      message="Could not read the installed version. Check the command on this worker."
      detail={tool.versionError}
    />
    <CliProblem message="Could not check the latest version. Try checking again." detail={item.latest?.error} />
    <CliProblem message="Could not start the update. Check this CLI and retry." detail={cli.errors[key]} />
    {#if tool.install?.state === "failed"}
      {#if tool.install.error}<CliProblem
          message="Update failed. Review the details and retry."
          detail={tool.install.error}
        />
      {:else}<p class="text-xs/5 text-rose-700 dark:text-rose-400" role="alert">
          Update failed. Check this CLI on the worker.
        </p>{/if}
    {/if}
  </div>
{/snippet}

{#snippet list()}
  {#each groups as group (group.key)}
    {@const eligible = group.targets}
    {#if !compact && eligible.length > 1}
      <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <h3 class="break-anywhere min-w-0 text-sm/5 font-medium">{group.name}</h3>
        <Button
          size="sm"
          aria-label={`Update all ${group.name} installations`}
          disabled={unavailable || inFlight(eligible)}
          onclick={() => void updateAll(eligible)}>Update all</Button
        >
      </div>
    {/if}
    {#each group.rows as entry (entry.key)}{@render row(entry)}{/each}
  {:else}
    <p class={["text-sm/5 text-muted", compact ? "pb-2 text-xs/5" : "px-4 py-3"]}>No reported CLI updates.</p>
  {/each}
  {#if cli.errors["check/"] || cli.notes["check/"]}<div class={compact ? "pb-2" : "px-4 py-2"}>
      <CliProblem
        message="Could not check every CLI. Check the worker’s connection and retry."
        detail={cli.errors["check/"]}
      />
      <ActionNote note={cli.notes["check/"]} />
    </div>{/if}
{/snippet}

{#if workers.length}
  {#if compact}
    <section class="border-t border-divider" aria-label="Agent CLIs">
      <div class="flex flex-wrap items-center gap-2 py-2">
        <h3 class="mr-auto text-sm/5 font-semibold">Agent CLIs</h3>
        {@render actions()}
      </div>
      {@render list()}
    </section>
  {:else}
    <SettingsGroup title="Agent CLI updates" {actions}>{@render list()}</SettingsGroup>
  {/if}
{/if}
