<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
  import { validExactThreadFilePath } from "@canopy/domain/thread-files";
  import { useCreativePanel } from "./creative-panel.svelte.ts";
  import CreativeStudio from "./CreativeStudio.svelte";

  let {
    threadId,
    file,
    target,
    oncite,
    dirty,
    text,
  }: {
    threadId: string;
    file: ui.ThreadFile;
    target: WorkspaceFileTarget;
    oncite: () => Promise<void>;
    dirty: boolean;
    text: string;
  } = $props();

  const panel = useCreativePanel();

  const path = $derived(
    validExactThreadFilePath(target.path) ? target.path : "./" + file.relativePath.replaceAll("\\", "/"),
  );

  const exact = $derived({ threadId: target.threadId, path });
</script>

{#if dirty}
  <p class="p-3 text-sm text-muted">Save or discard your changes before opening the preview.</p>
{:else if !validExactThreadFilePath(path)}
  <p class="p-3 text-sm text-muted">Open a Creative preview inside this workspace.</p>
{:else}
  <CreativeStudio
    target={exact}
    command={exact}
    source={file.truncated ? undefined : text}
    {oncite}
    onpanel={panel && threadId === target.threadId ? (view) => panel().open(view) : undefined}
  />
{/if}
