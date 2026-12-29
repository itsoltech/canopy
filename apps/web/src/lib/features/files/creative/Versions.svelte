<script lang="ts">
  import type { CreativePreview } from "@canopy/domain/creative-preview";
  import type { TimelineView } from "@canopy/domain/timeline-view";
  import type { CreativeSession } from "./creative-session.svelte.ts";
  import type { CreativeEditor } from "./creative-editor.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let {
    session,
    editor,
    preview,
    onpanel,
  }: {
    session: CreativeSession;
    editor: CreativeEditor;
    preview: CreativePreview;
    onpanel?: ((view: TimelineView) => void) | undefined;
  } = $props();

  function switchVersion(direction: "older" | "newer") {
    const revision = direction === "older" ? preview.previous : session.newer;

    if (revision) void session.open({ path: session.target.path, revision }, undefined, direction);
  }

  function showPanel() {
    const range = session.selection;
    onpanel?.({
      path: session.target.path,
      revision: preview.revision,
      frame: range?.from ?? session.frame,
      ...(range && { end: range.to }),
    });
  }
</script>

<div class="flex shrink-0 items-center gap-1 border-b border-divider py-1 pr-2 pl-3">
  <div class="min-w-0 flex-1">
    <h2 class="truncate text-sm font-medium" title={preview.composition}>{preview.composition}</h2>
    {#if preview.caption}<p class="truncate text-xs text-muted" title={preview.caption}>{preview.caption}</p>{/if}
  </div>
  <div class="grid size-4 shrink-0 place-items-center">
    {#if session.pending || session.loadingLayers || editor.preparing}
      <span
        role="status"
        aria-label={editor.preparing
          ? "Checking render settings"
          : session.pending
            ? "Opening version"
            : "Loading layers"}><Spinner /></span
      >
    {/if}
  </div>
  {#if !editor.archive}
    <Button
      size="sm"
      aria-label="Render a new version"
      title="Render a new version"
      variant="ghost"
      disabled={editor.busy}
      onclick={() => editor.prepare()}>Render</Button
    >
  {/if}
  {#if preview.previous || session.newer}
    <div role="group" aria-label="Preview version" class="flex shrink-0 items-center">
      <IconButton
        size="sm"
        label="Show previous version"
        icon="chevron-left"
        disabled={!preview.previous || session.pending}
        onclick={() => switchVersion("older")}
      />
      <span class="w-16 text-center font-mono text-xs text-muted" title={preview.revision}
        >{preview.revision.slice(0, 8)}</span
      >
      <IconButton
        size="sm"
        label="Show next version"
        icon="chevron-right"
        disabled={!session.newer || session.pending}
        onclick={() => switchVersion("newer")}
      />
    </div>
  {/if}
  {#if onpanel}
    <IconButton
      size="sm"
      label="Open timeline in side panel"
      icon="panel-right"
      data-open-creative
      onclick={showPanel}
    />
  {/if}
</div>
