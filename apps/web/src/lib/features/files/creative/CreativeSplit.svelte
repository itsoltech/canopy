<script lang="ts">
  import type { Snippet } from "svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import ResizeHandle from "#lib/shared/ui/ResizeHandle.svelte";
  import { clampSize, type ResizeChange } from "#lib/shared/ui/resize-handle.ts";

  let { monitor, tracks }: { monitor: Snippet; tracks: Snippet } = $props();

  const id = $props.id();
  let height = $state(0);
  let minimum = $state(0);
  const min = $derived(minimum);
  const max = $derived(Math.max(min, height - minimum));
  const reset = $derived(clampSize(height * 0.4, { min, max }));
  const saved = $derived(devicePreferences.view.creativeTimelineRatio);
  let value = $derived(clampSize(saved * height || reset, { min, max }));

  function change({ size, reason }: ResizeChange) {
    devicePreferences.setView({ creativeTimelineRatio: reason === "reset" ? 0 : size / height });
  }
</script>

<div class="relative flex min-h-[22rem] min-w-0 flex-1 flex-col" bind:clientHeight={height}>
  <span class="invisible absolute h-44" bind:clientHeight={minimum}></span>
  {@render monitor()}
  <div {id} class="relative flex min-h-44 shrink-0 flex-col" style:height="{value}px">
    {#if max > min}
      <ResizeHandle
        label="Resize timeline"
        controls={id}
        grows="up"
        {value}
        {min}
        {max}
        {reset}
        onresize={(size) => (value = size)}
        onchange={change}
        class="z-10"
      />
    {/if}
    {@render tracks()}
  </div>
</div>
