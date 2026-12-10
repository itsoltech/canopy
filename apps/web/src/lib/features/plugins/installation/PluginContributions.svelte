<script lang="ts">
  import type { PluginManifest } from "#lib/features/plugins/contract.ts";
  import {
    PLUGIN_ACTIVITY_EVENT,
    type PluginActivityField,
    type PluginActivitySubscription,
  } from "@canopy/domain/plugin-package";
  import { pluginComponentTargetLabel, pluginLayerTargetLabel } from "#lib/features/plugins/host/catalog.ts";

  let { manifest }: { manifest: PluginManifest } = $props();
  const { components, layers, commands, settings, desktopWidget } = $derived(manifest.contributions);
  const componentVerbs = { replace: "Replace", wrap: "Wrap", decorate: "Decorate" };
  const layerPlacement = { belowContent: "Below content", aboveContent: "Above content" };

  const activityScopes: Record<PluginActivitySubscription["scope"], string> = {
    current:
      "Reads names and work status for the open thread and related threads, or the open bot conversation, on this gateway.",
    project: "Reads names and work status in the current project on this gateway.",
    gateway: "Reads names and work status for your threads and bots on this gateway only.",
  };

  const activityFields: Record<PluginActivityField, string> = {
    tools: "tool metadata",
    usage: "token totals",
    messages: "message metadata",
    messageText: "the text of agent and bot replies",
  };

  const listFormatter = new Intl.ListFormat("en", { type: "conjunction" });
</script>

{#snippet activityDisclosure(activity: PluginActivitySubscription)}
  {@const fields = activity.fields ?? []}
  {@const labels = fields
    .filter((field) => field !== "messages" || !fields.includes("messageText"))
    .map((field) => activityFields[field])}
  <p class="text-muted">
    {activityScopes[activity.scope]}
    {#if labels.length}
      Also reads {listFormatter.format(labels)}.
    {/if}
  </p>
{/snippet}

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
          {#if component.activity}{@render activityDisclosure(component.activity)}{/if}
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
          {#if layer.activity}{@render activityDisclosure(layer.activity)}{/if}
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
          {#if command.activity}{@render activityDisclosure(command.activity)}{/if}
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
    {#if desktopWidget.activity}{@render activityDisclosure(desktopWidget.activity)}{/if}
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
