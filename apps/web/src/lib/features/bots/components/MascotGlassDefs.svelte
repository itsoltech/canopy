<svelte:options namespace="svg" />

<script lang="ts">
  import { mascotGlassBevel, mascotGlassGradients, type MascotGlassPalette } from "../mascot.ts";

  let { uid, glass }: { uid: string; glass: MascotGlassPalette } = $props();
  const gradients = $derived(mascotGlassGradients(glass));
  const bevel = $derived(mascotGlassBevel(glass));
</script>

<defs>
  {#each gradients.linear as { name, x1, y1, x2, y2, stops } (name)}
    <linearGradient id="{uid}-{name}" {x1} {y1} {x2} {y2}>
      {#each stops as [offset, color, opacity = 1] (offset)}
        <stop {offset} stop-color={color} stop-opacity={opacity} class="mascot-stop" />
      {/each}
    </linearGradient>
  {/each}
  {#each gradients.radial as { name, cx, cy, r, stops } (name)}
    <radialGradient id="{uid}-{name}" {cx} {cy} {r}>
      {#each stops as [offset, color, opacity = 1] (offset)}
        <stop {offset} stop-color={color} stop-opacity={opacity} class="mascot-stop" />
      {/each}
    </radialGradient>
  {/each}
  <filter id="{uid}-bevel" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceAlpha" stdDeviation={bevel.blur} result="softEdge" />
    {#each bevel.edges as { name, dx, dy, color, opacity } (name)}
      <feOffset in="softEdge" {dx} {dy} result="{name}Offset" />
      <feComposite in="SourceAlpha" in2="{name}Offset" operator="out" result="{name}Edge" />
      <feFlood flood-color={color} flood-opacity={opacity} result="{name}Color" class="mascot-flood" />
      <feComposite in="{name}Color" in2="{name}Edge" operator="in" result={name} />
    {/each}
    <feMerge>
      {#each bevel.edges as { name } (name)}<feMergeNode in={name} />{/each}
    </feMerge>
  </filter>
</defs>

<style>
  .mascot-stop {
    transition: stop-color var(--duration-fast) var(--ease-in-out);
  }
  .mascot-flood {
    transition: flood-color var(--duration-fast) var(--ease-in-out);
  }
  :global(:where(html:not([data-motion="full"]))) {
    .mascot-stop,
    .mascot-flood {
      transition: none;
    }
  }
</style>
