<script lang="ts">
  import type { ResearchTrial } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let {
    trial,
    pin,
    busy,
    class: className,
  }: {
    trial: ResearchTrial;
    pin: (trial: ResearchTrial) => void;
    busy: number | undefined;
    class?: ClassValue;
  } = $props();
</script>

<IconButton
  class={className}
  icon="star"
  size="sm"
  label={`${trial.marked ? "Unpin" : "Pin"} ${trial.index ? "round " + trial.index : "baseline"}`}
  iconClass={trial.marked ? "fill-amber-500 text-amber-600 dark:text-amber-400" : undefined}
  aria-pressed={!!trial.marked}
  loading={busy === trial.index}
  disabled={busy !== undefined}
  onclick={() => pin(trial)}
/>
