<script lang="ts">
  import type { UsageGlance } from "@canopy/domain/sidebar-usage";
  import type { ClassValue } from "svelte/elements";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import { usageIndicatorTone } from "./usage-indicator-tone.ts";

  let { item, class: className }: { item: UsageGlance; class?: ClassValue } = $props();
  const provider = $derived(providerKeyOf(item.provider));
  const fill = $derived(Math.min(100, Math.max(0, item.percentLeft ?? 0)));
</script>

<span class={["relative grid size-7 shrink-0 place-items-center", className]} aria-hidden="true">
  <svg viewBox="0 0 28 28" class="pointer-events-none absolute inset-0 size-full -rotate-90" fill="none">
    <circle cx="14" cy="14" r="12" stroke-width="2" class="stroke-zinc-950/10 dark:stroke-white/10" />
    {#if fill > 0 || item.tone === "extra"}
      <circle
        cx="14"
        cy="14"
        r="12"
        pathLength="100"
        stroke-width="2"
        stroke-linecap="round"
        stroke-dasharray={item.tone === "extra" ? "94 100" : `${fill} 100`}
        class={["stroke-current", usageIndicatorTone[item.tone]]}
      />
    {/if}
  </svg>
  {#if provider}<ProviderIcon {provider} size="sm" />{/if}
</span>
