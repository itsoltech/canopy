<script lang="ts">
  import type { Snippet } from "svelte";
  import type { JsonObject } from "@canopy/domain/json";
  import { pluginInstallations } from "../installation/state.svelte.ts";
  import type { PluginComponentTarget } from "./catalog.ts";
  import PluginSurface from "./PluginSurface.svelte";

  let {
    target,
    model,
    instance,
    children,
    onaction,
    enabled = true,
    preserveOriginal = false,
  }: {
    target: PluginComponentTarget;
    model: JsonObject;
    instance?: string;
    children: Snippet;
    onaction?: (action: string) => boolean;
    enabled?: boolean;
    preserveOriginal?: boolean;
  } = $props();

  const contributions = $derived(
    enabled
      ? pluginInstallations.active.flatMap((plugin) =>
          (plugin.manifest.contributions.components ?? [])
            .filter((entry) => entry.target === target)
            .map((entry) => ({ plugin, entry })),
        )
      : [],
  );

  const implementation = $derived(contributions.find(({ entry }) => entry.mode !== "decorate"));
  const decorations = $derived(contributions.filter(({ entry }) => entry.mode === "decorate").slice(0, 4));
</script>

{#if preserveOriginal}
  {#if implementation}
    {#key implementation.plugin.digest}
      <div class="max-h-32 shrink-0 overflow-auto empty:hidden">
        <PluginSurface
          plugin={implementation.plugin}
          render={implementation.entry.render}
          activity={implementation.entry.activity}
          {model}
          {instance}
          onhostaction={onaction}
          preserveOriginal
        />
      </div>
    {/key}
  {/if}
  {@render children()}
{:else if implementation}
  {#key implementation.plugin.digest}
    <PluginSurface
      plugin={implementation.plugin}
      render={implementation.entry.render}
      activity={implementation.entry.activity}
      original={children}
      {model}
      {instance}
      onhostaction={onaction}
      requireOriginal={implementation.entry.mode === "wrap"}
    />
  {/key}
{:else}
  {@render children()}
{/if}
{#each decorations as { plugin, entry } (plugin.digest + entry.render)}
  <div class="max-h-32 shrink-0 overflow-auto empty:hidden">
    <PluginSurface
      {plugin}
      render={entry.render}
      activity={entry.activity}
      {model}
      {instance}
      onhostaction={onaction}
      decoration
    />
  </div>
{/each}
