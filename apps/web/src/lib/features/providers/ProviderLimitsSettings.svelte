<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui, type Provider } from "@canopy/contracts";
  import {
    applyProviderLimits,
    hasCustomProviderLimits,
    providerLimitCatalog,
    setProviderLimitIndicator,
    setProviderLimitVisible,
    type ProviderLimitEntry,
    type ProviderLimitGroup,
  } from "@canopy/domain/provider-limit-display";
  import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
  import { usageSummary } from "@canopy/domain/usage-summary";
  import AccountConfigNotices from "#lib/features/computers/AccountConfigNotices.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { sharedProxies } from "#lib/features/proxies/proxies.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import ProviderLimitCard from "./ProviderLimitCard.svelte";
  import UsageGlance from "./UsageGlance.svelte";

  const overview = useOverview();
  const settings = useSettings();
  const proxies = sharedProxies();
  const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

  const accounts = $derived(sidebarUsageAccounts(overview.workers, clock.now));
  const rawRows = $derived(usageSummary(accounts, proxies.data?.proxies ?? [], clock.now));
  const filtered = $derived(applyProviderLimits(rawRows, settings.providerLimits, clock.now));
  const catalog = $derived(providerLimitCatalog(rawRows, settings.providerLimits, clock.now));
  const customized = $derived(hasCustomProviderLimits(settings.providerLimits));

  function indicatorSummary(group: ProviderLimitGroup): string {
    if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT) {
      const target = group.limits.find((entry) => entry.key === group.indicatorLimitKey);

      return target?.name ?? "Specific limit";
    }

    if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LOWEST || !group.supportsDefaultVsLowest)
      return "Lowest visible";

    return "Default";
  }

  const groupByProvider = $derived(new Map(catalog.map((group) => [group.provider, group] as const)));

  async function toggleLimit(provider: Provider, entry: ProviderLimitEntry, visible: boolean) {
    const next = setProviderLimitVisible(settings.providerLimits, provider, entry.key, visible, entry.name);
    await settings.updateProviderLimits(next);
  }

  async function changeIndicator(
    provider: Provider,
    mode: ui.ProviderLimitIndicatorMode,
    limitKey?: string,
    label?: string,
  ) {
    const next = setProviderLimitIndicator(settings.providerLimits, provider, mode, limitKey, label);
    await settings.updateProviderLimits(next);
  }

  async function restoreDefaults() {
    await settings.updateProviderLimits(create(ui.ProviderLimitsSettingsSchema));
  }
</script>

<AccountConfigNotices section="providerLimits" />

{#if catalog.length}
  <SettingsGroup
    title="Navigation rail indicator"
    description="Choose which limits appear in the Provider limits popover and drive each indicator bar."
  >
    {#snippet actions()}
      <Button size="sm" icon="arrow-path" disabled={!customized} onclick={() => void restoreDefaults()}
        >Restore defaults</Button
      >
    {/snippet}
    <div class="flex flex-wrap items-center gap-4 px-4 py-3.5">
      <div
        class="grid size-9 shrink-0 place-items-center rounded-lg bg-zinc-950/4 ring-1 ring-zinc-950/8 dark:bg-white/5 dark:ring-white/10"
        aria-hidden="true"
      >
        {#if filtered.glance.length}
          <UsageGlance glance={filtered.glance} compact />
        {:else if filtered.rows.length}
          <Icon name="bars-3" class="size-4 fill-zinc-500 dark:fill-zinc-400" />
        {:else}
          <span class="grid w-6 gap-1 opacity-40">
            <span class="h-1 rounded-full bg-zinc-400 dark:bg-zinc-600"></span>
            <span class="h-1 rounded-full bg-zinc-400 dark:bg-zinc-600"></span>
          </span>
        {/if}
      </div>
      <div class="min-w-0 flex-1">
        {#if filtered.glance.length}
          <ul role="list" class="grid gap-1 text-sm/5 tabular-nums">
            {#each filtered.glance as item (item.provider)}
              {@const group = groupByProvider.get(item.provider)}
              <li class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span class="font-medium text-zinc-950 dark:text-white">{item.name}</span>
                {#if group}<span class="text-zinc-500 dark:text-zinc-400">{indicatorSummary(group)}</span>{/if}
                <span
                  class={item.tone === "extra"
                    ? "text-violet-700 dark:text-violet-400"
                    : item.tone === "danger"
                      ? "text-rose-600 dark:text-rose-400"
                      : item.tone === "warning"
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-zinc-600 dark:text-zinc-300"}
                >
                  {item.tone === "extra"
                    ? "Extra usage"
                    : item.percentLeft !== undefined
                      ? `${whole.format(item.percentLeft)}% left`
                      : "Reported"}
                </span>
              </li>
            {/each}
          </ul>
        {:else if rawRows.length}
          <p class="text-sm/5 text-zinc-500 dark:text-zinc-400">
            {filtered.rows.length
              ? "No indicator bars shown. The popover stays reachable from the navigation rail."
              : "All reported limits are hidden from the indicator and popover."}
          </p>
        {:else}
          <p class="text-sm/5 text-zinc-500 dark:text-zinc-400">
            No live readings right now. Saved rules stay ready below.
          </p>
        {/if}
      </div>
    </div>
  </SettingsGroup>

  <div class="grid gap-4">
    {#each catalog as group (group.provider)}
      <ProviderLimitCard
        {group}
        ontoggle={(entry, visible) => void toggleLimit(group.provider, entry, visible)}
        onindicator={(mode, limitKey, label) => void changeIndicator(group.provider, mode, limitKey, label)}
      />
    {/each}
  </div>
{:else}
  <EmptyState
    icon="bars-3"
    title="No limits reported yet"
    description="Limits appear here once a connected worker or proxy reports account usage."
  />
{/if}
