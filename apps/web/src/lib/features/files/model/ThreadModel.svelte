<script lang="ts">
  import { FileResolution, ThreadFileChangeKind as Kind, type ui } from "@canopy/contracts";
  import { isExactThreadFilePath } from "@canopy/domain/thread-files";
  import { workspaceChanges } from "@canopy/domain/workspace-changes";
  import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
  import { workspaceMediaUrl } from "#lib/features/files/api.ts";
  import FileLookup from "#lib/features/files/FileLookup.svelte";
  import ModelPreview from "#lib/features/files/model/ModelPreview.svelte";
  import type { ModelView } from "@canopy/domain/model-view";
  import type { Format } from "#lib/features/files/model/geometry.ts";
  import { workspaceStore } from "#lib/features/workspace/workspace.svelte.ts";
  import Delayed from "#lib/shared/ui/Delayed.svelte";

  let {
    target,
    format,
    inline = true,
    command,
    change,
    revision = 0,
  }: {
    target: WorkspaceFileTarget;
    format: Format;
    inline?: boolean;
    change?: ModelView | undefined;
    command?: ModelView | undefined;
    revision?: number;
  } = $props();

  let file = $state.raw<ui.ThreadFile>();
  let lookup = $state.raw<ui.ThreadFile>();
  let error = $state("");
  let refreshing = $state(false);
  let notice = $state("");
  let watchStatus = $state("");
  let selected = "";
  let reader: AbortController | undefined;
  const path = $derived(file?.relativePath);
  const mediaPath = $derived(isExactThreadFilePath(target.path) ? target.path : file?.path || target.path);

  function invalidate(message: string) {
    reader?.abort();
    file = lookup = undefined;
    selected = "";
    error = message;
  }

  export async function refresh(path = selected) {
    reader?.abort();
    const controller = new AbortController();
    reader = controller;
    selected = path;
    error = "";
    notice = "";
    refreshing = true;

    try {
      const result = await workspaceStore.api.read(target, path || target.path, "", controller.signal);

      if (controller.signal.aborted) return;
      lookup = result;
      file =
        result.resolution === FileResolution.FOUND || result.resolution === FileResolution.UNSPECIFIED
          ? result
          : undefined;
    } catch (cause) {
      if (!controller.signal.aborted)
        invalidate(cause instanceof Error ? cause.message : "Could not open the model. Try again.");
    } finally {
      if (!controller.signal.aborted) refreshing = false;
    }
  }

  $effect(() => {
    void revision;
    void refresh("");

    return () => reader?.abort();
  });

  const moved = "The working directory changed. Refresh the model.";

  $effect(() => {
    const threadId = target.threadId;

    return workspaceStore.watchFiles((change) => {
      if (change && change.threadId !== threadId) return;

      if (!change || change.revoked) invalidate("File access ended. Reopen the thread to check access.");
      else if (change.checkoutChanged) invalidate(moved);
      else if (file?.path === change.path) notice = "The file changed. Refresh the model.";
    });
  });

  // Watch for writes, but leave the next transfer to the reader, even during a burst of saves.
  $effect(() => {
    if (!path) return;
    let connected = false;
    const relative = path;
    watchStatus = "";

    return workspaceChanges(workspaceStore).retain(target.threadId, {
      directories: [],
      files: [relative],
      update(update) {
        if (
          update.changes.some((change) => change.kind === Kind.ROOT_CHANGED) ||
          (file?.rootIdentity && update.rootIdentity && file.rootIdentity !== update.rootIdentity)
        ) {
          invalidate(moved);

          return;
        }

        if (update.changes.some((change) => change.path === relative && change.kind !== Kind.DIRECTORY_INVALIDATED))
          notice = "The file changed. Refresh the model.";
        else if (connected && update.revalidateRequired) notice = "Refresh the model to check for changes.";
        connected = true;
      },
      status(message) {
        watchStatus = message;
      },
    });
  });
</script>

{#if error}
  <p role="alert" class="grid h-full place-items-center p-4 text-center text-sm text-muted">{error}</p>
{:else if file}
  <div class="flex h-full flex-col">
    {#if notice || watchStatus}
      <p class="px-3 pt-2 text-sm text-muted sm:text-xs" role="status">{notice || watchStatus}</p>
    {/if}
    <div class="relative min-h-0 flex-1">
      {#if refreshing}
        <p role="status" class="absolute inset-0 z-10 grid place-items-center bg-panel text-sm text-muted">
          Refreshing the model…
        </p>
      {/if}
      <ModelPreview
        {inline}
        {command}
        {change}
        {target}
        {file}
        {format}
        src={workspaceMediaUrl("model", target.threadId, mediaPath, target.itemId)}
      />
    </div>
  </div>
{:else if lookup}
  <div class="h-full overflow-auto p-4">
    <FileLookup file={lookup} path={target.path} onselect={(path) => void refresh(path)} />
  </div>
{:else}
  <Delayed><p role="status" class="grid h-full place-items-center text-sm text-muted">Opening the file…</p></Delayed>
{/if}
