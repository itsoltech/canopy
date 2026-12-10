<script lang="ts">
  import type { AdvisorConfig } from "@canopy/contracts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { advisorReviewOptions } from "@canopy/ui/advisor";

  let {
    advisor,
    disabled = false,
    compact = false,
    onchange,
  }: {
    advisor: AdvisorConfig;
    disabled?: boolean;
    compact?: boolean;
    onchange: (value: AdvisorConfig) => void;
  } = $props();
</script>

{#each advisorReviewOptions as { key, label, title, hint } (key)}
  {@const reviewLabel = compact ? title : label}
  <div class="flex items-start justify-between gap-3">
    <span class="min-w-0 text-base/6 font-medium text-zinc-950 sm:text-sm/5 dark:text-white">
      {reviewLabel}
      {#if !compact}
        <span class="mt-0.5 block text-sm/5 font-normal text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{hint}</span>
      {/if}
    </span>
    <Switch
      name={key}
      label={reviewLabel}
      checked={advisor[key]}
      {disabled}
      onchange={(checked) => onchange({ ...advisor, [key]: checked })}
      class="mt-0.5"
    />
  </div>
{/each}
