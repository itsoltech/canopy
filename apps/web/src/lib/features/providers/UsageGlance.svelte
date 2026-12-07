<script lang="ts">
  import type { UsageGlance } from "@canopy/domain/sidebar-usage";
  import type { ClassValue } from "svelte/elements";
  import { usageIndicatorTone } from "./usage-indicator-tone.ts";

  /** `compact`: narrower bars for the navigation rail's square trigger. */
  let {
    glance,
    compact = false,
    class: className,
  }: { glance: readonly UsageGlance[]; compact?: boolean; class?: ClassValue } = $props();
</script>

<span aria-hidden="true" class={["grid gap-1", compact ? "w-6" : "w-10", className]}>
  {#each glance as item (item.provider)}
    <span class="relative h-1 overflow-hidden rounded-full bg-zinc-950/10 dark:bg-white/10">
      <span
        class={["absolute inset-y-0 left-0 min-w-0.5 rounded-full bg-current", usageIndicatorTone[item.tone]]}
        style:width={`${item.tone === "extra" ? 100 : (item.percentLeft ?? 0)}%`}
      ></span>
      {#if item.tone === "extra"}<span class="absolute inset-y-0 left-2 w-0.5 bg-surface"></span>{/if}
    </span>
  {/each}
</span>
