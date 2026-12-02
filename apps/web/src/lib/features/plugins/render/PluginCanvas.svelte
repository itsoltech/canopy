<script lang="ts">
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import type { PluginScene } from "../contract.ts";
  import { mountPluginCanvas } from "./canvas.ts";

  let { scene, assets }: { scene: PluginScene; assets: ReadonlyMap<string, Blob> } = $props();

  function attach(element: HTMLCanvasElement) {
    const renderer = mountPluginCanvas(element);
    $effect(() => renderer?.update(scene, assets, motionPreferences.reduced));

    return () => renderer?.dispose();
  }
</script>

<canvas
  {@attach attach}
  class="pointer-events-none absolute inset-0 block size-full"
  width="1"
  height="1"
  aria-hidden="true"
></canvas>
