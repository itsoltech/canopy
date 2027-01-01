<script lang="ts">
  import { useShell } from "#lib/features/navigation/shell.ts";
  import { page } from "$app/state";
  import UpdatesIndicator from "#lib/features/desktop/UpdatesIndicator.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { pendingHabitCount } from "#lib/features/memory/habit-suggestions.svelte.ts";
  import { habitSuggestionCount } from "#lib/features/memory/habits-format.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import SidebarUsage from "#lib/features/providers/SidebarUsage.svelte";
  import { isSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import UsageReportSummary from "#lib/features/usage/UsageReportSummary.svelte";
  import WorkersSummary from "#lib/features/workers/WorkersSummary.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { Placement } from "#lib/shared/ui/floating.ts";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import NavRailItem from "./NavRailItem.svelte";
  import SidebarFooterPopover from "./SidebarFooterPopover.svelte";
  import { footerPopovers } from "./footer-popovers.svelte.ts";

  /**
   * The rail's tools, anchored to its bottom. Optional indicators (Connection, Provider limits, Workers) sit above
   * the persistent tools so hiding them leaves no blank holes and showing them grows upward without shifting the
   * tools below. Summary panels open at `placement`: to the right of the rail, their bottom edge at the trigger.
   */
  let {
    placement = "right-end",
    labelled = false,
    onOpenUsage,
  }: { placement?: Placement; labelled?: boolean; onOpenUsage: () => void } = $props();

  const shell = useShell();
  const footer = footerPopovers();
  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const tip = $derived({ placement });
  const workerCount = $derived(overview.workers.length);
  const online = $derived(overview.workers.filter((w) => w.online).length);
  const workersLabel = $derived(`Open worker settings, ${online} of ${workerCount} workers online`);
  const manageWorkers = $derived(capabilities?.supports("/settings/workers") ?? true);

  // Settings as a page (loaded on its own) or over the current one.
  const settingsActive = $derived(isSettingsRoute(page.route.id) || isSettingsRoute(page.shallow?.route?.id));
  const habitCount = $derived(pendingHabitCount(overview, capabilities));

  const iconLink =
    "relative grid size-9 shrink-0 place-items-center rounded-lg text-icon-muted hover:bg-zinc-950/5 hover:text-icon-emphasis focus-ring sm:size-[var(--navigation-control-size,2rem)] dark:hover:bg-white/5 desktop:cursor-default";
</script>

<!-- Optional indicators grow to the left of Updates in the expanded rail. -->
<div class={labelled ? "flex flex-wrap justify-end gap-(--rail-gap) pointer-coarse:gap-4" : "contents"}>
  <ConnectionStatus
    hasSnapshot={overview.resyncs > 0}
    recovery={overview.recovery}
    connection={overview.connection}
    quietWhenLive={capabilities?.ownGateway ?? false}
    {placement}
  />
  <SidebarUsage panel={footer.providerUsage} panelForProvider={footer.providerPanel} {placement} />
  {#if overview.resyncs > 0 && workerCount !== 1}
    <SidebarFooterPopover panel={footer.workers} label="Workers" {placement}>
      {#snippet trigger(props)}
        {#snippet mark()}
          <Icon name="server" />
          {#if online < workerCount}
            <span class="pointer-events-none absolute top-1 right-1 flex"><StatusDot tone="amber" /></span>
          {/if}
        {/snippet}
        {#if manageWorkers}
          <a
            {...props}
            href="/settings/workers"
            aria-label={workersLabel}
            class={iconLink}
            {@attach tooltip(workersLabel, { ...tip, when: () => !footer.workers.isOpen() })}
            >{@render mark()}<TouchTarget /></a
          >
        {:else}
          <div
            {...props}
            onclick={undefined}
            role="img"
            aria-label={`${online} of ${workerCount} workers online`}
            class={[iconLink, "hover:bg-transparent"]}
          >
            {@render mark()}
          </div>
        {/if}
      {/snippet}
      <WorkersSummary onclose={footer.workers.close} />
    </SidebarFooterPopover>
  {/if}
  <UpdatesIndicator panel={footer.updates} {placement} />
</div>
{#if shell.openDecisions}
  <NavRailItem
    icon="queue-list"
    title="Decisions"
    action="Open decisions"
    {labelled}
    tooltipOptions={tip}
    onclick={shell.openDecisions}
  />
{/if}
{#if shell.openActivity}
  <NavRailItem
    icon="calendar-days"
    title="Activity"
    action="Open activity"
    {labelled}
    tooltipOptions={tip}
    onclick={shell.openActivity}
  />
{/if}
{#if capabilities?.supports("/usage") ?? true}
  <SidebarFooterPopover panel={footer.usage} label="Usage" {placement}>
    {#snippet trigger(props)}
      <NavRailItem
        trigger={props}
        icon="table-cells"
        title="Usage"
        action="Open usage report"
        {labelled}
        tooltipOptions={{ ...tip, when: () => !footer.usage.isOpen() }}
        onclick={() => {
          props.onclick();
          onOpenUsage();
        }}
      />
    {/snippet}
    <UsageReportSummary open={footer.usage.isOpen()} />
  </SidebarFooterPopover>
{/if}
<NavRailItem
  href="/settings"
  icon="cog-6-tooth"
  title="Settings"
  action="Open settings"
  {labelled}
  class={[settingsActive && "text-icon-emphasis"]}
  status={habitCount ? { tone: "attention", description: habitSuggestionCount(habitCount) } : undefined}
  tooltipOptions={tip}
/>
