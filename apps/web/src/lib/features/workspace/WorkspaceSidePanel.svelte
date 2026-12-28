<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { focusPanelSwitch, panelModes as modes } from "./WorkspacePanelActions.svelte";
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

  const modeLabel = $derived(modes.find((mode) => mode.value === workspace.panelMode)?.label);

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
  <div class="density-chrome flex h-full min-h-0 min-w-0 flex-col bg-surface">
    <div
      class={[
        "@container/panel-bar flex shrink-0 items-center justify-between gap-1 px-3",
        docked ? "h-(--app-bar-height)" : "h-12",
      ]}
      data-window-end={docked || undefined}
      data-window-drag={docked || undefined}
      data-workspace-panel-header={docked || undefined}
    >
      <SegmentedChoice
        class="workspace-panel-modes @max-[19rem]/panel-bar:hidden"
        label="Side panel"
        bind:value={workspace.panelMode}
        options={modes}
      />
      <div class="flex min-w-0 @min-[19rem]/panel-bar:hidden">
        <DropdownMenu label="Side panel" placement="bottom-start">
          {#snippet trigger(props)}
            {@const label = `Side panel: ${modeLabel}`}
            <Button variant="ghost" size="sm" class="max-w-full" aria-label={label} {...props} {@attach tooltip(label)}>
              <span class="truncate @max-[8rem]/panel-bar:hidden">{modeLabel}</span><Icon
                name="chevron-down"
                size="xs"
              />
            </Button>
          {/snippet}
          {#each modes as mode (mode.value)}
            <MenuCheckItem
              checked={mode.value === workspace.panelMode}
              onselect={() => (workspace.panelMode = mode.value)}>{mode.label}</MenuCheckItem
            >
          {/each}
        </DropdownMenu>
      </div>
      <IconButton
        size="sm"
        icon={docked ? "panel-right" : "x-mark"}
        label="Close side panel"
        onclick={() => {
          const mode = workspace.panelMode;
          workspace.panelOpen = false;
          if (docked) void focusPanelSwitch(mode);
        }}
      />
    </div>
    <div class="workspace-panel-views min-h-0 flex-1 border-t border-divider">
      {#if unavailable}<EmptyState title="Worktree removed" description={unavailable} />{:else}
        {#if active && workspace.panelMode === "model"}
          {#key workspace.models}<ModelSidePanel panel={workspace.models} />{/key}
        {:else if active && workspace.panelMode === "creative"}
          {#await import("./CreativeSidePanel.svelte") then creative}
            {#key workspace.creative}
              <creative.default {workspace} />
            {/key}
          {/await}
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
  <Dialog bind:open={() => sheet, (value) => (workspace.panelOpen = value)} title="Side panel" bare fullscreen>
    {#if sheet}<div class="h-(--window-safe-height) min-h-0 pt-3">{@render content(true)}</div>{/if}
  </Dialog>
{/if}
