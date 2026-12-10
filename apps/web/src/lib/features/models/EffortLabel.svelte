<script lang="ts">
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  let {
    label,
    compact,
    rank = 0,
    total = 5,
    display,
  }: {
    label: string;
    compact?: string | undefined;
    rank?: number;
    total?: number;
    display?: "name" | "bars";
  } = $props();

  const barCount = $derived(Math.max(total, 1));
  const barHeight = (index: number) => 5 + index * 2;

  // The icon uses a 16-unit scale. Longer provider scales must still fit its height.
  const scaleHeight = $derived(Math.max(16, barHeight(barCount - 1)));
</script>

<span class={["flex items-center", display === "bars" ? "h-(--icon-standard)" : "min-h-lh"]}>
  {#if (display ?? devicePreferences.values.effortDisplay) === "bars"}
    <span role="img" aria-label={label} class="flex items-end gap-0.5" {@attach tooltip(label)}>
      {#each Array.from({ length: barCount }) as _, index (index)}<span
          aria-hidden="true"
          style:height="calc(var(--icon-standard) * {barHeight(index) / scaleHeight})"
          class={["w-1 rounded-sm bg-current", index > rank && "opacity-20"]}
        ></span>{/each}
    </span>
  {:else}
    <span class="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap [text-box:trim-both_cap_alphabetic]"
      >{compact ?? label}</span
    >
  {/if}
</span>
