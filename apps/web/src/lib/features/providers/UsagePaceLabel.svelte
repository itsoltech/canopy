<script lang="ts" module>
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  export const paceTargetLabel = (expectedLeft: number) => `Steady-use target: ${number.format(expectedLeft)}% left`;
</script>

<script lang="ts">
  import type { UsagePace } from "@canopy/domain/provider-usage";
  import type { ClassValue } from "svelte/elements";
  import type { Placement } from "#lib/shared/ui/floating.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  let {
    pace,
    id,
    placement = "top",
    class: className,
  }: {
    pace: UsagePace;
    id?: string;
    placement?: Placement;
    class?: ClassValue;
  } = $props();

  const targetLabel = $derived(paceTargetLabel(pace.expectedLeft));

  const paceLabel = $derived(
    pace.difference === 0
      ? "On pace"
      : pace.difference < 0
        ? `Ahead of pace · ${number.format(-pace.difference)} pp`
        : `Spare capacity · ${number.format(pace.difference)} pp`,
  );
</script>

<div {id} class={["tabular-nums", className]}>
  {#if id}<p class="sr-only">{targetLabel}</p>{/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -- Keyboard focus reveals the exact target on the meter. -->
  <p
    tabindex="0"
    {@attach tooltip(targetLabel, { placement })}
    class={[
      "w-fit rounded-sm whitespace-nowrap focus-ring",
      pace.difference < 0 ? "text-amber-700 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400",
    ]}
  >
    {paceLabel}
  </p>
</div>
