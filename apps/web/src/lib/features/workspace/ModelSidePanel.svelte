<script lang="ts">
  import { fileName } from "@canopy/domain/file-references";
  import { modelFormat } from "@canopy/domain/thread-files";
  import { attachmentUrl } from "#lib/features/attachments/preview.ts";
  import ModelPreview from "#lib/features/files/model/ModelPreview.svelte";
  import ThreadModel from "#lib/features/files/model/ThreadModel.svelte";
  import type { ModelPanel } from "#lib/features/files/model/model-panel.svelte.ts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  let { panel }: { panel: ModelPanel } = $props();
  let reader = $state<ThreadModel>();
  const source = $derived(panel.source);
  const path = $derived(source && ("threadId" in source ? source.path : source.name));
  const format = $derived(path && modelFormat(path));
</script>

<section aria-label="3D preview" class="flex h-full min-h-0 flex-col overflow-auto">
  <div class="flex shrink-0 items-center gap-2 px-3 py-2">
    <h2 class="min-w-0 flex-1 truncate text-sm font-medium text-ink" title={path}>
      {path ? fileName(path) : "3D preview"}
    </h2>
    {#if source && "threadId" in source}
      <IconButton size="sm" label="Refresh model" icon="arrow-path" onclick={() => reader?.refresh()} />
    {/if}
    <label class="flex shrink-0 items-center gap-2 text-sm text-ink sm:text-(length:--type-compact)">
      Follow agent
      <Switch
        size="sm"
        label="Follow agent"
        name="follow-model"
        checked={panel.following}
        onchange={(enabled) => panel.follow(enabled)}
      />
    </label>
  </div>
  {#if panel.command?.caption}
    <p role="status" class="px-3 pb-2 text-sm wrap-anywhere text-muted sm:text-(length:--type-compact)">
      {panel.command.caption}
    </p>
  {/if}
  {#if source && format}
    <div class="min-h-56 flex-1">
      {#key source}
        {#if "threadId" in source}
          <ThreadModel
            bind:this={reader}
            target={source}
            {format}
            inline={false}
            command={panel.command}
            change={panel.change}
            revision={panel.refresh}
          />
        {:else}
          <ModelPreview
            {format}
            target={source}
            file={{ size: source.sizeBytes, sha256: source.sha256 }}
            src={attachmentUrl(source)}
          />
        {/if}
      {/key}
    </div>
  {:else}
    <div class="grid flex-1 place-content-center p-4">
      <EmptyState
        title={panel.following ? "Waiting for a model" : "No model selected"}
        description={panel.following
          ? "Ask the agent to show a model or check its dimensions."
          : "Turn on Follow agent to see live changes to the camera and animation."}
      />
    </div>
  {/if}
</section>
