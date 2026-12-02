<script lang="ts">
  import { pluginInstallations } from "../installation/state.svelte.ts";
  import type { PluginLayerTarget } from "./catalog.ts";
  import { layerKey, pluginInput } from "./input.svelte.ts";
  import PluginLayerView from "./PluginLayerView.svelte";

  let {
    target,
    position,
  }: {
    target: PluginLayerTarget;
    position: "belowContent" | "aboveContent";
  } = $props();

  const entries = $derived(
    pluginInstallations.active.flatMap((plugin) =>
      (plugin.manifest.contributions.layers ?? [])
        .filter((layer) => layer.target === target && layer.position === position)
        .map((layer) => ({ layer, plugin })),
    ),
  );

  const passive = $derived(entries.filter(({ layer }) => layer.input !== "interactive").slice(0, 2));
  const interactive = $derived(entries.find(({ plugin, layer }) => pluginInput.matches(plugin, layer)));
</script>

{#if passive.length || interactive}
  <div
    data-plugin-layer-placement={position}
    class={["pointer-events-none absolute inset-0 isolate", position === "aboveContent" ? "z-20" : "-z-10"]}
  >
    {#each passive as { plugin, layer } (layerKey(plugin, layer))}
      <PluginLayerView {plugin} {layer} />
    {/each}
    {#if interactive}
      {#key layerKey(interactive.plugin, interactive.layer)}
        <PluginLayerView plugin={interactive.plugin} layer={interactive.layer} />
      {/key}
    {/if}
  </div>
{/if}
