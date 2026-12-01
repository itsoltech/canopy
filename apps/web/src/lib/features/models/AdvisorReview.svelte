<script lang="ts">
  import type { AdvisorConfig } from "@canopy/contracts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { advisorReviewOptions } from "@canopy/ui/advisor";

  let {
    advisor,
    disabled = false,
    onchange,
  }: { advisor: AdvisorConfig; disabled?: boolean; onchange: (value: AdvisorConfig) => void } = $props();
</script>

{#each advisorReviewOptions as { key, label, hint } (key)}
  <div class="flex items-start justify-between gap-3">
    <span class="grid min-w-0 gap-0.5">
      <span class="text-base/6 font-medium text-zinc-950 sm:text-sm/5 dark:text-white">{label}</span>
      <span class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{hint}</span>
    </span>
    <Switch
      name={key}
      {label}
      checked={advisor[key]}
      {disabled}
      onchange={(checked) => onchange({ ...advisor, [key]: checked })}
      class="mt-0.5"
    />
  </div>
{/each}
