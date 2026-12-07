<script lang="ts">
  import type { Provider } from "@canopy/contracts";
  import { applyProviderLimits } from "@canopy/domain/provider-limit-display";
  import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
  import { usageSummary, usageSummaryNotes } from "@canopy/domain/usage-summary";
  import type { FooterPopover } from "#lib/features/navigation/footer-popovers.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { sharedProxies } from "#lib/features/proxies/proxies.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import type { Placement } from "#lib/shared/ui/floating.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProviderLimitRing from "./ProviderLimitRing.svelte";
  import ProviderLimitsPopover from "./ProviderLimitsPopover.svelte";
  import UsageGlance from "./UsageGlance.svelte";

  let {
    panel,
    panelForProvider,
    placement,
  }: { panel: FooterPopover; panelForProvider: (provider: Provider) => FooterPopover; placement: Placement } = $props();

  const slot = "grid size-9 shrink-0 place-items-center sm:size-8";
  const overview = useOverview();
  const settings = useSettings();
  const proxies = sharedProxies();
  const proxyList = $derived(proxies.data?.proxies ?? []);
  const accounts = $derived(sidebarUsageAccounts(overview.workers, clock.now));
  const rawRows = $derived(usageSummary(accounts, proxyList, clock.now));
  const filtered = $derived(applyProviderLimits(rawRows, settings.providerLimits, clock.now));
  const notes = $derived(usageSummaryNotes(proxyList));
  const hasUsageProxy = $derived(proxyList.some((proxy) => proxy.kind === "cliproxyapi" && proxy.usedBy.length));

  const showRings = $derived(
    devicePreferences.values.providerLimitsLayout === "separate" && filtered.glance.length > 0,
  );

  const rowsByProvider = $derived(new Map(filtered.rows.map((row) => [row.provider, row] as const)));
  const sharedGlance = $derived(showRings ? [] : filtered.glance);

  const sharedRows = $derived(
    showRings
      ? filtered.rows.filter((row) => !filtered.glance.some((item) => item.provider === row.provider))
      : filtered.rows,
  );

  const showShared = $derived(sharedGlance.length || sharedRows.length || (showRings ? notes.length : hasUsageProxy));

  const sharedLabel = $derived(
    `Open provider settings. ${[
      ...sharedGlance.map((item) => `${item.label}.`),
      ...(!sharedGlance.length && sharedRows.length
        ? [`${sharedRows.length} provider ${sharedRows.length === 1 ? "limit" : "limits"} available.`]
        : []),
      ...notes.map((note) => note.text),
    ].join(" ")}`.trim(),
  );
</script>

{#if showRings}
  {#each filtered.glance as item (item.provider)}
    {@const row = rowsByProvider.get(item.provider)}
    <ProviderLimitsPopover
      panel={panelForProvider(item.provider)}
      {placement}
      providerName={item.name}
      label={`Open provider limit settings. ${item.label}.`}
      rows={row ? [row] : []}
      hiddenLimits={!row}
      class={slot}
    >
      {#snippet mark()}<ProviderLimitRing {item} />{/snippet}
    </ProviderLimitsPopover>
  {/each}
{/if}

{#if showShared}
  <ProviderLimitsPopover
    {panel}
    {placement}
    label={sharedLabel}
    rows={sharedRows}
    {notes}
    hiddenLimits={!filtered.rows.length && !showRings && rawRows.length > 0}
    class={slot}
  >
    {#snippet mark()}
      {#if sharedGlance.length}
        <UsageGlance glance={sharedGlance} compact />
      {:else}
        <Icon name={sharedRows.length ? "bars-3" : "link"} class="size-4 fill-zinc-500 dark:fill-zinc-400" />
      {/if}
    {/snippet}
  </ProviderLimitsPopover>
{:else if !showRings}
  <div class={slot}></div>
{/if}
