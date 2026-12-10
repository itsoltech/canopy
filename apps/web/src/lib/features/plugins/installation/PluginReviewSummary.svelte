<script lang="ts">
  import type { PluginInstallation } from "./state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import PluginContributions from "./PluginContributions.svelte";

  /** What activating a package approves: its identity, source, digest and declared interface areas. */
  let {
    item,
    repository,
    switching,
    stale,
    safeMode,
    message,
  }: {
    item: PluginInstallation | undefined;
    repository: PluginInstallation["repository"];
    switching: boolean;
    stale: boolean;
    safeMode: boolean;
    message: string;
  } = $props();

  const manifest = $derived(item?.package?.manifest);
</script>

{#if item && manifest}
  <div class="space-y-4 text-base/6 sm:text-sm/6">
    <dl class="space-y-1">
      <div class="flex flex-wrap gap-x-2">
        <dt class="text-muted">Plugin</dt>
        <dd class="min-w-0 font-semibold wrap-anywhere"><bdi>{manifest.name}</bdi></dd>
      </div>
      <div class="flex flex-wrap gap-x-2">
        <dt class="text-muted">Plugin ID</dt>
        <dd class="min-w-0 font-mono wrap-anywhere">{manifest.id}</dd>
      </div>
      <div class="flex flex-wrap gap-x-2">
        <dt class="text-muted">Version</dt>
        <dd class="min-w-0 wrap-anywhere">{manifest.version}</dd>
      </div>
      {#if repository}
        <div class="flex flex-wrap gap-x-2">
          <dt class="text-muted">Repository</dt>
          <dd class="min-w-0 wrap-anywhere"><bdi>{repository.url}</bdi></dd>
        </div>
        <div class="flex flex-wrap gap-x-2">
          <dt class="text-muted">Commit</dt>
          <dd class="min-w-0 font-mono wrap-anywhere"><bdi>{repository.commit}</bdi></dd>
        </div>
      {:else}
        <div class="flex flex-wrap gap-x-2">
          <dt class="text-muted">ZIP file</dt>
          <dd class="min-w-0 wrap-anywhere"><bdi>{item.filename || "Imported file"}</bdi></dd>
        </div>
      {/if}
      <div class="flex flex-wrap gap-x-2">
        <dt class="text-muted">SHA-256</dt>
        <dd class="min-w-0 font-mono wrap-anywhere">{item.digest}</dd>
      </div>
    </dl>
    {#if !item.enabled && !safeMode}
      <p>
        Activating approves this exact package. A plugin can use the data Canopy passes to its listed interface areas on
        this device.
      </p>
      {#if switching}<p>The active package with this plugin ID keeps running until you activate this one.</p>{/if}
    {/if}
    <PluginContributions {manifest} />
    {#if message}
      <Alert tone="error">{message}</Alert>
    {:else if stale && !item.enabled}
      <Alert tone="warning">Plugin settings changed. Review the plugin again to continue.</Alert>
    {/if}
  </div>
{:else}
  <p role="status" class="text-muted">This package is no longer available.</p>
{/if}
