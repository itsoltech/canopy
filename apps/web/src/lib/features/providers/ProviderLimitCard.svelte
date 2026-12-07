<script lang="ts">
  import { ui } from "@canopy/contracts";
  import type { ProviderLimitEntry, ProviderLimitGroup } from "@canopy/domain/provider-limit-display";
  import type { UsageTone } from "@canopy/domain/sidebar-usage";
  import type { ClassValue } from "svelte/elements";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SettingsCard from "#lib/shared/ui/SettingsCard.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import type { SelectOption } from "#lib/shared/ui/listbox.ts";

  let {
    group,
    disabled = false,
    ontoggle,
    onindicator,
    class: className,
  }: {
    group: ProviderLimitGroup;
    disabled?: boolean;
    ontoggle: (entry: ProviderLimitEntry, visible: boolean) => void;
    onindicator: (mode: ui.ProviderLimitIndicatorMode, limitKey?: string, label?: string) => void;
    class?: ClassValue;
  } = $props();

  const selectId = $props.id();
  const providerKey = $derived(providerKeyOf(group.provider));
  const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

  const countText = $derived.by(() => {
    if (!group.totalCount) return "";

    if (group.visibleCount === 0) return "Hidden from popover";

    if (group.visibleCount === group.totalCount) return `All ${group.totalCount} in popover`;

    return `${group.visibleCount} of ${group.totalCount} in popover`;
  });

  const indicatorValue = $derived.by(() => {
    if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT && group.indicatorLimitKey)
      return `limit:${group.indicatorLimitKey}`;

    if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LOWEST) return "mode:lowest";

    if (group.indicatorMode === ui.ProviderLimitIndicatorMode.HIDDEN) return "mode:hidden";

    return "mode:auto";
  });

  const indicatorOptions = $derived.by((): SelectOption[] => {
    const base: SelectOption[] = group.supportsDefaultVsLowest
      ? [
          {
            value: "mode:auto",
            label: "Default",
            description: "Longest visible window, warning from lowest visible",
          },
          {
            value: "mode:lowest",
            label: "Lowest visible",
            description: "Fill and warning follow the lowest visible limit",
          },
          { value: "mode:hidden", label: "Hidden", description: "Omit from the indicator" },
        ]
      : [
          {
            value: "mode:auto",
            label: "Lowest visible",
            description: "Fill and warning follow the lowest visible pool",
          },
          { value: "mode:hidden", label: "Hidden", description: "Omit from the indicator" },
        ];

    const specific: SelectOption[] = group.limits.map((entry, index) => ({
      value: `limit:${entry.key}`,
      label: entry.name,
      description:
        entry.reported && entry.percentLeft !== undefined
          ? `${whole.format(entry.percentLeft)}% left`
          : entry.placeholder
            ? "No current reading"
            : "Not reported right now",
      group: "Specific limit",
      separator: index === 0,
    }));

    return [...base, ...specific];
  });

  function chooseIndicator(value: string) {
    if (value === "mode:auto") {
      onindicator(ui.ProviderLimitIndicatorMode.AUTO);

      return;
    }

    if (value === "mode:lowest") {
      onindicator(ui.ProviderLimitIndicatorMode.LOWEST);

      return;
    }

    if (value === "mode:hidden") {
      onindicator(ui.ProviderLimitIndicatorMode.HIDDEN);

      return;
    }

    if (value.startsWith("limit:")) {
      const key = value.slice(6);
      const entry = group.limits.find((item) => item.key === key);
      onindicator(ui.ProviderLimitIndicatorMode.LIMIT, key, entry?.name);
    }
  }

  const barTone = (tone: UsageTone) =>
    tone === "danger"
      ? "bg-rose-600 dark:bg-rose-400"
      : tone === "warning"
        ? "bg-amber-600 dark:bg-amber-400"
        : "bg-zinc-500 dark:bg-zinc-400";

  const textTone = (tone: UsageTone) =>
    tone === "danger"
      ? "text-rose-600 dark:text-rose-400"
      : tone === "warning"
        ? "text-amber-700 dark:text-amber-400"
        : "text-zinc-600 dark:text-zinc-300";
</script>

<SettingsCard class={["divide-y divide-zinc-950/5 dark:divide-white/8", className]}>
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 bg-zinc-950/2 px-4 py-3 dark:bg-white/2">
    <div class="flex min-w-0 items-center gap-2.5">
      {#if providerKey}<ProviderIcon provider={providerKey} size="sm" />{/if}
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 class="truncate text-base/6 font-semibold text-zinc-950 sm:text-sm/6 dark:text-white">{group.name}</h3>
        {#if countText}<span class="text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400"
            >{countText}</span
          >{/if}
        {#if group.extra}<Badge compact tone="violet">Extra usage</Badge>{/if}
      </div>
    </div>
    <div class="flex max-w-full min-w-0 flex-wrap items-center gap-2">
      <label for={selectId} class="shrink-0 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400"
        >Indicator bar</label
      >
      <div class="w-52 max-w-full min-w-0">
        <Select
          id={selectId}
          name={`provider-limit-indicator-${group.provider}`}
          aria-label={`${group.name} indicator bar`}
          value={indicatorValue}
          options={indicatorOptions}
          {disabled}
          onchange={chooseIndicator}
        />
      </div>
    </div>
  </div>

  {#if group.limits.length}
    <ul role="list" class="divide-y divide-zinc-950/5 dark:divide-white/8">
      {#each group.limits as entry (entry.key)}
        <li class="flex items-center justify-between gap-4 px-4 py-3">
          <div
            class={[
              "grid min-w-0 flex-1 gap-1 transition-opacity duration-(--duration-fast) ease-smooth-out motion-reduce:transition-none",
              !entry.visible && "opacity-55",
            ]}
          >
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="text-base/6 font-medium text-zinc-950 sm:text-sm/5 dark:text-white">{entry.name}</span>
              {#if entry.isIndicatorTarget}<Badge compact>Indicator bar</Badge>{/if}
            </div>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm/5 tabular-nums sm:text-xs/5">
              {#if entry.reported && entry.percentLeft !== undefined}
                <span
                  aria-hidden="true"
                  class="relative h-1 w-14 shrink-0 overflow-hidden rounded-full bg-zinc-950/10 dark:bg-white/10"
                >
                  <span
                    class={["absolute inset-y-0 left-0 min-w-0.5 rounded-full", barTone(entry.tone)]}
                    style:width={`${entry.percentLeft}%`}
                  ></span>
                </span>
                <span class={textTone(entry.tone)}>{whole.format(entry.percentLeft)}% left</span>
                {#if entry.resetText}<span class="text-zinc-500 dark:text-zinc-400">{entry.resetText}</span>{/if}
              {:else if entry.placeholder}
                <span class="text-zinc-500 dark:text-zinc-400">No current reading</span>
              {:else}
                <span class="text-zinc-500 dark:text-zinc-400">Not reported right now</span>
              {/if}
            </div>
          </div>
          <div class="flex shrink-0 items-center">
            <Switch
              checked={entry.visible}
              name={`provider-limit-${group.provider}-${entry.key}`}
              label={`Show ${entry.name} in popover`}
              {disabled}
              onchange={(checked) => ontoggle(entry, checked)}
            />
          </div>
        </li>
      {/each}
    </ul>
  {:else if group.extra}
    <p class="px-4 py-3 text-sm/5 text-zinc-500 dark:text-zinc-400">
      Extra usage is active with no individual limit windows reported.
    </p>
  {/if}
</SettingsCard>
