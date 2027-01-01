<script lang="ts">
  import { tick } from "svelte";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";
  import { fileName } from "@canopy/domain/file-references";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import CreativeStudio from "#lib/features/files/creative/CreativeStudio.svelte";

  let { workspace }: { workspace: ThreadWorkspace } = $props();
  const panel = $derived(workspace.creative);
  const command = $derived(panel.command);
  const path = $derived(command?.path);
  const target = $derived(path && { path, threadId: panel.threadId });

  async function cite() {
    if (!workspace.wide) workspace.panelOpen = false;
    workspace.view.select("thread");
    await tick();
  }
</script>

<section class="flex h-full min-h-0 flex-col" aria-label="Creative timeline">
  <div class="flex shrink-0 items-center gap-1 border-b border-divider py-1 pr-3 pl-3">
    <span class="min-w-0 flex-1 truncate text-sm text-muted sm:text-xs" title={path}
      >{path ? fileName(path) : "Creative"}</span
    >
    {#if target}
      <IconButton
        size="sm"
        label="Load latest version"
        icon="arrow-path"
        onclick={() => {
          if (path) panel.command = { path };
        }}
      />
      <IconButton
        size="sm"
        label="Open file in a tab"
        icon="arrows-pointing-out"
        onclick={() => {
          if (!target) return;
          workspace.view.open(target);
          if (workspace.current) workspace.panelOpen = false;
        }}
      />
    {/if}
    <label class="flex shrink-0 items-center gap-2 pl-1 text-sm sm:text-(length:--type-compact)">
      Follow agent
      <Switch
        size="sm"
        label="Follow agent"
        name="follow-creative"
        checked={panel.following}
        onchange={(enabled) => panel.follow(enabled)}
      />
    </label>
  </div>
  {#if target && command}
    <div class="min-h-0 flex-1">
      <CreativeStudio {target} {command} oncite={cite} />
    </div>
  {:else}
    <div class="grid flex-1 place-content-center p-4">
      <EmptyState
        title={panel.following ? "Waiting for a preview" : "No preview selected"}
        description="Ask your agent for a Remotion timeline or open a .creative.json file in Files."
      />
    </div>
  {/if}
</section>
