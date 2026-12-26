<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { researchFileSize } from "@canopy/ui/autoresearch-plans";
  import { textTones } from "#lib/shared/ui/tone.ts";

  let {
    transferred,
    reused,
    class: className,
  }: {
    transferred: number;
    reused: number;
    class?: ClassValue;
  } = $props();
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1 text-sm/5 tabular-nums", className]}>
  <div class="flex flex-wrap justify-between gap-x-3">
    <span class={textTones.sky}>{researchFileSize(transferred)} transferred</span>
    <span class={textTones.emerald}>{researchFileSize(reused)} reused</span>
  </div>
  {#if transferred || reused}
    <div aria-hidden="true" class="flex h-1 overflow-hidden rounded-full">
      <div class={["bg-current", textTones.sky]} style:flex-grow={transferred}></div>
      <div class={["bg-current", textTones.emerald]} style:flex-grow={reused}></div>
    </div>
  {/if}
</div>
