<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import WorkspaceFiles from "./WorkspaceFiles.svelte";
  import ModelSidePanel from "./ModelSidePanel.svelte";
  import WorkspacePreview from "./WorkspacePreview.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  let {
    state: workspace,
    root,
    width,
    threadId,
    worker,
    offline = "",
    unavailable = "",
  }: {
    state: ThreadWorkspace;
    root: string;
    width: number;
    threadId: string;
    worker?: ui.Worker;
    offline?: string;
    unavailable?: string;
  } = $props();

  const open = $derived(workspace.filesOpen);

  const sheet = $derived(
    workspace.width > 0 &&
      !workspace.wide &&
      workspace.panelOpen &&
      !(workspace.panelMode === "preview" && workspace.previewTabActive),
  );

  let used = $state(false);
  let filesUsed = $state(false);
  let previewUsed = $state(false);
  let diffUsed = $state(false);

  $effect.pre(() => {
    void threadId;
    used = false;
    filesUsed = false;
    previewUsed = false;
    diffUsed = false;
  });

  $effect(() => {
    if (!open && !sheet) return;
    used = true;

    if (workspace.panelMode === "files") filesUsed = true;

    if (workspace.panelMode === "preview") previewUsed = true;

    if (workspace.panelMode === "diff") diffUsed = true;
  });
</script>

{#snippet content(active: boolean, docked = false)}
  <div class="density-chrome @container/workspace-panel flex h-full min-h-0 min-w-0 flex-col bg-surface">
    <div
      class={[
        "flex shrink-0 items-center justify-between gap-(--app-bar-gap) px-3",
        docked ? "h-(--app-bar-height)" : "h-12",
      ]}
      data-window-end={docked || undefined}
      data-window-drag={docked || undefined}
      data-workspace-panel-header={docked || undefined}
    >
      <SegmentedChoice
        class="workspace-panel-modes"
        label="Side panel"
        bind:value={workspace.panelMode}
        options={[
          { value: "files", label: "Files" },
          { value: "diff", label: "Diff" },
          { value: "preview", label: "Preview" },
          { value: "model", label: "3D" },
        ]}
      />
      <IconButton
        size="sm"
        icon={docked ? "panel-right" : "x-mark"}
        label="Close side panel"
        onclick={() => (workspace.panelOpen = false)}
      />
    </div>
    <div class="workspace-panel-views min-h-0 flex-1 border-t border-divider">
      {#if unavailable}<EmptyState title="Worktree removed" description={unavailable} />{:else}
        {#if active && workspace.panelMode === "model"}
          {#key workspace.models}<ModelSidePanel panel={workspace.models} />{/key}
        {/if}
        <div
          class="h-full min-h-0"
          class:hidden={workspace.panelMode !== "diff"}
          inert={workspace.panelMode !== "diff"}
        >
          {#if diffUsed}
            {#await import("./WorkspaceDiffList.svelte") then module}
              {#key workspace.view}<module.default
                  view={workspace.view}
                  active={active && workspace.panelMode === "diff"}
                  onopen={() => {
                    if (!workspace.wide) workspace.panelOpen = false;
                  }}
                />{/key}
            {/await}
          {/if}
        </div>
        <div
          class="h-full min-h-0"
          class:hidden={workspace.panelMode !== "files"}
          inert={workspace.panelMode !== "files"}
        >
          {#if filesUsed}
            <WorkspaceFiles
              view={workspace.view}
              {root}
              onopen={() => {
                if (!workspace.wide) workspace.panelOpen = false;
              }}
            />
          {/if}
        </div>
        <div
          class="h-full min-h-0"
          class:hidden={workspace.panelMode !== "preview"}
          inert={workspace.panelMode !== "preview"}
        >
          {#if previewUsed}
            <WorkspacePreview
              state={workspace}
              {worker}
              {offline}
              location="sidebar"
              active={active && workspace.panelMode === "preview" && !workspace.previewTabActive}
            />
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/snippet}

{#if workspace.wide}
  <aside
    aria-label="Side panel"
    class="workspace-panel-viewport min-h-0 min-w-0 overflow-hidden"
    inert={!open}
    data-collapsed={!open || undefined}
  >
    <div class="t-panel absolute inset-y-0 flex min-h-0 flex-col bg-surface" style:width={`${width}px`}>
      {#if used}{@render content(open, true)}{/if}
    </div>
  </aside>
{:else}
  <Dialog
    bind:open={() => sheet, (value) => (workspace.panelOpen = value)}
    title="Files, diff, preview and 3D"
    bare
    fullscreen
  >
    {#if sheet}<div class="h-(--window-safe-height) min-h-0 pt-3">{@render content(true)}</div>{/if}
  </Dialog>
{/if}
