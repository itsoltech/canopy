<script lang="ts">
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
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { Placement } from "#lib/shared/ui/floating.ts";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import SidebarFooterPopover from "./SidebarFooterPopover.svelte";
  import { footerPopovers } from "./footer-popovers.svelte.ts";

  /**
   * The rail's tools, pushed to its bottom. Provider limits and Workers come and go with live state, so their slots
   * keep their size while empty: no other tool moves when they appear, also when the rail scrolls in a short window.
   * Summary panels open at `placement`: to the right of the rail, their bottom edge at the trigger.
   */
  let {
    placement = "right-end",
    onOpenUsage,
    onOpenActivity,
  }: { placement?: Placement; onOpenUsage: () => void; onOpenActivity: () => void } = $props();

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
  const settingsLabel = $derived(habitCount ? `Open settings, ${habitSuggestionCount(habitCount)}` : "Open settings");

  /** A tool's place, kept while the tool is absent. */
  const slot = "grid size-9 shrink-0 place-items-center sm:size-8";

  const iconLink =
    "relative grid size-9 shrink-0 place-items-center rounded-lg text-icon-muted hover:bg-zinc-950/5 hover:text-icon-emphasis focus-ring sm:size-8 dark:hover:bg-white/5 desktop:cursor-default";
</script>

<div class={slot}><SidebarUsage panel={footer.providerUsage} compact {placement} /></div>
<div class={slot}>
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
</div>
<UpdatesIndicator panel={footer.updates} {placement} />
{#if capabilities?.supportsMethod("GetOwnerActivity") ?? true}
  <IconButton icon="calendar-days" label="Open activity" tooltipOptions={tip} onclick={onOpenActivity} />
{/if}
{#if capabilities?.supports("/usage") ?? true}
  <SidebarFooterPopover panel={footer.usage} label="Usage" {placement}>
    {#snippet trigger(props)}
      <IconButton
        {...props}
        icon="table-cells"
        label="Open usage report"
        tooltipOptions={tip}
        tooltipText={footer.usage.isOpen() ? "" : undefined}
        onclick={() => {
          props.onclick();
          onOpenUsage();
        }}
      />
    {/snippet}
    <UsageReportSummary open={footer.usage.isOpen()} />
  </SidebarFooterPopover>
{/if}
<a
  href="/settings"
  class={[iconLink, settingsActive && "text-icon-emphasis"]}
  aria-label={settingsLabel}
  {@attach tooltip(settingsLabel, tip)}
>
  <Icon name="cog-6-tooth" />
  {#if habitCount}<span class="pointer-events-none absolute top-1 right-1 flex"><StatusDot tone="amber" /></span>{/if}
  <TouchTarget />
</a>
<ConnectionStatus
  hasSnapshot={overview.resyncs > 0}
  recovery={overview.recovery}
  connection={overview.connection}
  quietWhenLive={capabilities?.ownGateway ?? false}
  {placement}
/>
