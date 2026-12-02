<script lang="ts">
  import type { PluginManifest } from "#lib/features/plugins/contract.ts";
  import { PLUGIN_ACTIVITY_EVENT } from "@canopy/domain/plugin-package";
  import { pluginComponentTargetLabel, pluginLayerTargetLabel } from "#lib/features/plugins/host/catalog.ts";

  let { manifest }: { manifest: PluginManifest } = $props();
  const { components, layers, commands, settings, desktopWidget } = $derived(manifest.contributions);
  const componentVerbs = { replace: "Replace", wrap: "Wrap", decorate: "Decorate" };
  const layerPlacement = { belowContent: "Below content", aboveContent: "Above content" };
</script>

{#if components?.length}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Interface changes</h3>
    <ul class="space-y-1 pl-4">
      {#each components as component}
        {@const label = pluginComponentTargetLabel(component.target)}
        <li class="list-disc wrap-anywhere">
          {componentVerbs[component.mode]}
          {label ?? component.target}
          <span class="text-muted">{label ? `(${component.target})` : "(Unavailable in this version of Canopy)"}</span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if layers?.length}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Layers</h3>
    <ul class="space-y-1 pl-4">
      {#each layers as layer (layer.id)}
        {@const label = pluginLayerTargetLabel(layer.target)}
        <li class="list-disc wrap-anywhere">
          <bdi>{layer.id}</bdi>
          <span class="text-muted">
            · {label ? `${label} (${layer.target})` : layer.target} · {layerPlacement[layer.position]}
            {#if !label}· Unavailable in this version of Canopy{/if}
            {#if layer.input === "interactive"}· Requests pointer input{/if}
            {#if layer.events?.includes(PLUGIN_ACTIVITY_EVENT)}· Reads work status{/if}
          </span>
        </li>
      {/each}
    </ul>
    {#if layers.some((layer) => layer.input === "interactive")}
      <p class="text-muted">Canopy asks before a layer can capture pointer input.</p>
    {/if}
    {#if layers.some((layer) => layer.events?.includes(PLUGIN_ACTIVITY_EVENT))}
      <p class="text-muted">Canopy shares a combined work status for threads and bots.</p>
    {/if}
  </section>
{/if}

{#if commands?.length}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Commands</h3>
    <ul class="space-y-1 pl-4">
      {#each commands as command (command.id)}
        <li class="list-disc wrap-anywhere">
          <bdi>{command.title}</bdi>
          <span class="text-muted">({command.id})</span>
          {#if command.shortcut}<kbd class="font-mono">{command.shortcut}</kbd>{/if}
          {#if command.activateLayer}<span class="text-muted">· Starts {command.activateLayer}</span>{/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if desktopWidget}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Desktop widget</h3>
    <p class="text-muted">To show the widget, open its page in Settings → Plugin settings and choose a placement.</p>
    {#if desktopWidget.events?.includes(PLUGIN_ACTIVITY_EVENT)}
      <p class="text-muted">Once placed, the widget can read combined work status for threads and bots.</p>
    {/if}
  </section>
{/if}

{#if settings?.fields.length}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Plugin settings</h3>
    {#if manifest.entry}<p class="text-muted">The plugin can read these values.</p>{/if}
    <ul class="space-y-1 pl-4">
      {#each settings.fields as field (field.id)}
        <li class="list-disc wrap-anywhere"><bdi>{field.label}</bdi></li>
      {/each}
    </ul>
  </section>
{/if}

{#if Object.values(manifest.assets ?? {}).some((path) => path.endsWith(".wav"))}
  <section class="space-y-1">
    <h3 class="text-sm/6 font-semibold">Sound</h3>
    <p class="text-muted">Includes audio that the plugin can play with its scenes.</p>
  </section>
{/if}

{#if !components?.length && !layers?.length && !commands?.length && !settings?.fields.length && !desktopWidget}
  <p>This package adds no interface changes or settings.</p>
{/if}
