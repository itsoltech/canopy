<script lang="ts">
  import type { ProviderUsageWindow } from "@canopy/contracts";
  import { usageReset, usageWindowLabel } from "@canopy/domain/provider-usage";
  import type { ClassValue } from "svelte/elements";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";

  let {
    windows,
    billing,
    now,
    href,
    class: className,
  }: {
    windows: readonly ProviderUsageWindow[];
    billing?: string | undefined;
    now: number;
    href: string;
    class?: ClassValue;
  } = $props();

  const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });

  function summary(window: ProviderUsageWindow) {
    if (window.reached || (window.usedPercent ?? 0) >= 100) return "Usage limit reached";

    if (window.usedPercent === undefined) return "Usage limit almost reached";

    const remaining = (100 - window.usedPercent) / 100;

    return remaining < 0.01 ? `Less than ${percent.format(0.01)} left` : `${percent.format(remaining)} left`;
  }

  function limitLabel(window: ProviderUsageWindow) {
    const label = usageWindowLabel(window);

    if (window.label)
      return label.replace(/\bFive Hour Limit Remaining$/i, "5-hour limit").replace(/\bLimit Remaining$/i, "limit");

    return label.endsWith(" limit") ? label : `${label} limit`;
  }
</script>

<div
  data-composer-usage-warning
  class={[
    "flex min-h-12 min-w-0 flex-wrap items-center gap-x-3 px-3 text-sm/5 sm:min-h-7 sm:text-[0.8125rem]/5",
    className,
  ]}
  in:rise={{ instant: motionPreferences.reduced }}
>
  <div class="flex min-w-0 grow basis-60 items-start gap-2 py-1">
    <div class="flex h-5 shrink-0 items-center">
      <Icon name="exclamation-triangle" size="sm" tone="inherit" class="text-amber-700 dark:text-amber-300" />
    </div>
    <div role="status" class="grid min-w-0 gap-0.5 wrap-anywhere tabular-nums">
      {#if billing}<p class="font-medium text-ink">{billing}</p>{/if}
      {#each windows as window (`${window.key}:${window.windowMinutes}`)}
        {@const reset = usageReset(window, false, now)}
        <p class="text-muted">
          <strong class="font-medium text-ink">{summary(window)}</strong>{` · ${limitLabel(window)}`}{reset
            ? ` · ${reset}`
            : ""}
        </p>
      {/each}
    </div>
  </div>
  <ButtonLink {href} variant="text" size="sm" class="ml-auto pointer-coarse:min-h-11" data-keeps-compact
    >View usage</ButtonLink
  >
</div>
