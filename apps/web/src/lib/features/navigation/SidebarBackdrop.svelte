<script lang="ts">
  import { sidebarIdentity } from "@canopy/ui/sidebar-art";
  import SeasonalSidebarAccent from "./SeasonalSidebarAccent.svelte";
  import { seasonalScene } from "./seasonal-scene.svelte.ts";

  let { channel }: { channel: keyof typeof sidebarIdentity } = $props();
  const identity = $derived(sidebarIdentity[channel]);
</script>

<div
  class="sidebar-watermark pointer-events-none absolute inset-0 -z-10 overflow-hidden forced-colors:hidden"
  style:background-image={identity.gradient}
  style:--ink-light={identity.ink.light}
  style:--ink-dark={identity.ink.dark}
  aria-hidden="true"
>
  {@html identity.art}
  {#if seasonalScene.snow}<SeasonalSidebarAccent accent="snow" />{/if}
</div>

<style>
  .sidebar-watermark {
    color: light-dark(var(--ink-light), var(--ink-dark));
    background-size: 100% min(5.5rem, 100%);
    background-repeat: no-repeat;
  }
</style>
