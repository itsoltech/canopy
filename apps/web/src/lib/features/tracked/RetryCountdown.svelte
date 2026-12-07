<script lang="ts">
  import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { subscribeTime } from "#lib/shared/ticker.ts";

  /**
   * When Canopy reads a rate-limited source again: `Next try in 0:42`, then `Trying again…` once the time passed.
   * The digits are tabular and end the text, so nothing beside them moves. Seconds are not announced.
   */
  let { retryAt, class: className }: { retryAt: Timestamp; class?: ClassValue } = $props();

  let now = $state(Date.now());
  const seconds = $derived(Math.max(0, Math.ceil((timestampMs(retryAt) - now) / 1000)));
  const hours = $derived(Math.round(seconds / 3600));
  const pad = new Intl.NumberFormat("en", { minimumIntegerDigits: 2, useGrouping: false });

  $effect(() => subscribeTime((value) => (now = value)));
</script>

<span class={["shrink-0 whitespace-nowrap tabular-nums", className]}>
  {#if seconds >= 3600}Next try in {hours} {hours === 1 ? "hour" : "hours"}{:else if seconds > 0}Next try in {Math.floor(
      seconds / 60,
    )}:{pad.format(seconds % 60)}{:else}Trying again…{/if}
</span>
