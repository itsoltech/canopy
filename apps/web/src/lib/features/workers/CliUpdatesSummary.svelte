<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import {
    cliCheckTargets,
    cliInstalled,
    cliProduct,
    cliProductGroups,
    cliSupportsBulkUpdate,
    type CliUpdateRow,
    cliUpdateRows,
    cliVersion,
    methodLabel,
  } from "@canopy/domain/release/cli-updates";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { expand, rise } from "#lib/shared/ui/motion.ts";
  import ActionNote from "./ActionNote.svelte";
  import CliUpdateButton from "./CliUpdateButton.svelte";
  import UpdateRowAction from "./UpdateRowAction.svelte";
  import CliProblem from "./CliProblem.svelte";
  import { cliActions } from "./cli-tools.svelte.ts";
  import { updateCenter, type UpdatesState } from "./updates.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { osLabel } from "#lib/features/overview/workers.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";

  let {
    workers,
    compact = false,
    updates = updateCenter,
    onclose,
  }: {
    workers: readonly ui.Worker[];
    compact?: boolean;
    updates?: UpdatesState;
    onclose?: (() => void) | undefined;
  } = $props();

  const cli = cliActions();
  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const checks = $derived(cliCheckTargets(workers, overview?.computers.values() ?? []));
  const rows = $derived(cliUpdateRows(workers));
  const offline = $derived(!!capabilities && capabilities.state !== "ready");
  const unavailable = $derived(offline || capabilities?.supportsMethod("InstallCli") === false);
  const actionSize = $derived(compact ? "xs" : "sm");
  const checkLabel = "Check for agent CLI updates";

  const checkProps = $derived({
    icon: "arrow-path" as const,
    loading: cli.pending["check/"],
    disabled: offline || !checks.length || capabilities?.supportsMethod("CheckCliUpdates") === false,
    onclick: () => void cli.check("", checks),
  });

  const blocked = (worker: ui.Worker) => updates.cliBlocked(worker.id, worker.nodeId);

  const groups = $derived(
    cliProductGroups(rows, blocked).map((group) => ({
      ...group,
      // An installation already in progress still belongs to the batch shown in the header.
      batchSize:
        group.targets.length +
        group.rows.filter(
          ({ item, tool }) => tool.install?.state === "running" && cliInstalled(tool) && cliSupportsBulkUpdate(item),
        ).length,
    })),
  );

  const targets = $derived(groups.flatMap((group) => group.targets));
  const batchSize = $derived(groups.reduce((count, group) => count + group.batchSize, 0));

  const showFleet = $derived(batchSize > 1 && (compact || groups.filter((group) => group.batchSize).length > 1));

  const inFlight = (rows: readonly CliUpdateRow[]) => rows.some(({ key }) => cli.pending[key]);

  const updateAll = (rows: readonly CliUpdateRow[]) =>
    Promise.all(rows.map(({ worker, item }) => cli.install(worker, item, true)));
</script>

{#snippet actions()}
  {#if showFleet}
    <span class="inline-flex" transition:rise>
      <Button
        size={actionSize}
        disabled={unavailable || targets.length < 2 || inFlight(targets)}
        onclick={() => void updateAll(targets)}>Update all CLIs</Button
      >
    </span>
  {/if}
  {#if compact}
    <IconButton size="xs" label={checkLabel} {...checkProps} />
  {:else}
    <Button size="sm" aria-label={checkLabel} {...checkProps}>Check for updates</Button>
  {/if}
{/snippet}

{#snippet row({ worker, item, tool, key, label, individualOnly }: CliUpdateRow)}
  {@const provider = providerKeyOf(tool.provider)}
  {@const running = tool.install?.state === "running"}
  {@const individual = individualOnly || (running && !cliSupportsBulkUpdate(item))}
  <div class={["min-w-0", compact ? "py-2" : "px-4 py-3"]} transition:expand={{ instantReduced: true }}>
    <div class="flex items-center gap-2">
      {#if provider}<ProviderIcon {provider} agentId={tool.agentId} />{/if}
      <div class="min-w-0 flex-1">
        <p class={["font-medium wrap-anywhere text-ink", compact ? "text-xs/5" : "text-base/6 sm:text-sm/6"]}>
          {label}
        </p>
        <p class="text-xs/5 wrap-anywhere text-muted">
          {[
            worker.name,
            worker.os && osLabel(worker.os),
            cliProduct(tool),
            methodLabel(tool.method),
            batchSize > 1 && individual && "Update individually",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {#if tool.version || item.latest?.version}
          <p class="text-xs/5 wrap-anywhere text-muted">
            {[
              cliVersion(tool.agentId, tool.version),
              item.updateAvailable && cliVersion(tool.agentId, item.latest?.version ?? ""),
            ]
              .filter(Boolean)
              .join(" → ")}
          </p>
        {/if}
      </div>
      <UpdateRowAction {compact}>
        {#if running || item.action === "update"}
          <CliUpdateButton {worker} {item} disabled={unavailable || blocked(worker)} />
        {/if}
      </UpdateRowAction>
    </div>
    {#if !running && (item.blockedReason || item.managedBy)}<p
        class="text-xs/5 wrap-anywhere text-muted"
        transition:expand={{ instantReduced: true }}
      >
        {item.blockedReason || `Managed by ${item.managedBy}.`}
      </p>{/if}
    <CliProblem
      message="Could not read the installed version. Check the command on this worker."
      detail={tool.versionError}
    />
    <CliProblem message="Could not check the latest version. Try checking again." detail={item.latest?.error} />
    <CliProblem message="Could not start the update. Check this CLI and retry." detail={cli.errors[key]} />
    <CliProblem
      message="Update failed. Review the details and retry."
      detail={tool.install?.state === "failed" ? tool.install.error : undefined}
    />
    {#if tool.install?.state === "failed" && !tool.install.error}
      <p class="text-xs/5 text-rose-700 dark:text-rose-400" role="alert" transition:expand={{ instantReduced: true }}>
        Update failed. Check this CLI on the worker.
      </p>
    {/if}
  </div>
{/snippet}

{#snippet list()}
  {#each groups as group (group.key)}
    {@const eligible = group.targets}
    <div
      class={compact ? undefined : "divide-y divide-zinc-950/5 dark:divide-white/8"}
      transition:expand={{ instantReduced: true }}
    >
      {#if !compact && group.batchSize > 1}
        <div
          class="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
          transition:expand={{ instantReduced: true }}
        >
          <h3 class="min-w-0 text-sm/5 font-medium wrap-anywhere">{group.name}</h3>
          <Button
            size="sm"
            aria-label={`Update all ${group.name} installations`}
            disabled={unavailable || eligible.length < 2 || inFlight(eligible)}
            onclick={() => void updateAll(eligible)}>Update all</Button
          >
        </div>
      {/if}
      {#each group.rows as entry (entry.key)}{@render row(entry)}{/each}
    </div>
  {:else}
    <p
      class={["text-sm/5 text-muted", compact ? "pb-2 text-xs/5" : "px-4 py-3"]}
      transition:expand={{ instantReduced: true }}
    >
      {#if workers.some((worker) => worker.online)}
        No reported CLI updates.
      {:else}
        Connect a worker to check for CLI updates.
      {/if}
    </p>
  {/each}
  {#if cli.errors["check/"] || cli.notes["check/"]}<div
      class={compact ? "pb-2" : "px-4 py-2"}
      transition:expand={{ instantReduced: true }}
    >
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
      <div class="flex flex-wrap items-center gap-2 py-2 pointer-coarse:gap-x-3 pointer-coarse:py-3">
        <h3 class="mr-auto text-sm/5 font-semibold">Agent CLIs</h3>
        {@render actions()}
      </div>
      {@render list()}
      {#if capabilities?.supports("/settings/workers") ?? true}
        <p class="pb-2 text-xs/5">
          <TextLink href="/settings/workers#topic-agent-clis" onclick={onclose}>View CLIs by worker</TextLink>
        </p>
      {/if}
    </section>
  {:else}
    <SettingsGroup title="Agent CLI updates" {actions}>{@render list()}</SettingsGroup>
  {/if}
{/if}
