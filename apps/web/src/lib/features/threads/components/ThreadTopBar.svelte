<script lang="ts">
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import type { ui } from "@canopy/contracts";
  import { SvelteSet } from "svelte/reactivity";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
  import WorkspaceFilesToggle from "#lib/features/workspace/WorkspaceFilesToggle.svelte";
  import WorkspaceTabs from "#lib/features/workspace/WorkspaceTabs.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { useThreadActions } from "../thread-actions.svelte.ts";
  import ThreadMenuItems from "./ThreadMenuItems.svelte";
  import ThreadSyncProgress from "./ThreadSyncProgress.svelte";
  import SyncStatus from "#lib/shared/ui/SyncStatus.svelte";

  /** The thread page's header: project, workspace tabs, thread menu and the side panel toggles. */
  let {
    thread,
    project,
    view,
    workspaceState,
    away,
    worktreeRemoved,
    working,
    pending,
    onsearch,
    ontogglefiles,
    ontogglepreview,
  }: {
    thread: ui.Thread | undefined;
    project: ui.Project | undefined;
    view: ThreadState;
    workspaceState: ThreadWorkspace;
    /** Why the thread's computer is away (read-only meanwhile). */
    away: string | undefined;
    worktreeRemoved: boolean;
    working: boolean;
    /** Questions waiting for you. */
    pending: number;
    onsearch: () => void;
    ontogglefiles: () => void;
    ontogglepreview: () => void;
  } = $props();

  const threadActions = useThreadActions();
  const archiving = new SvelteSet<string>();
  const canArchive = $derived(thread && thread.status !== "archived" && !thread.deletedAt);

  async function archive(target: ui.Thread) {
    if (archiving.has(target.id)) return;
    archiving.add(target.id);

    try {
      await threadActions.run("archive", target);
    } finally {
      archiving.delete(target.id);
    }
  }
</script>

<TopBar description={worktreeRemoved ? "Read-only · Worktree removed" : away ? `Read-only. ${away}` : undefined}>
  {#if thread}
    <Crumb
      markOnly
      href={project ? (project.kind === "scratch" ? "/settings/threads" : projectHref(project.id)) : undefined}
      >{#snippet mark()}{#key thread.id}<SyncStatus
            delayMs={500}
            syncing={!away && !view.failure && view.connection !== "live"}
          >
            <ProjectMark
              name={project?.name ?? "?"}
              kind={project?.kind}
              color={project?.color}
              imageBase64={project?.imageBase64}
            />
          </SyncStatus>{/key}{/snippet}<span class="sr-only">{project?.name ?? "Project"}</span></Crumb
    >
  {:else}
    <Crumb><Skeleton class="size-5" /></Crumb>
  {/if}
  {#snippet workspace()}<WorkspaceTabs
      state={workspaceState}
      title={thread?.title ?? "Thread"}
      titleGenerating={thread?.titleGenerating}
      {working}
      {pending}
    />{/snippet}
  {#snippet actions()}
    {#if thread && canArchive}
      {@const target = thread}
      <Button
        variant="ghost"
        size="sm"
        icon="archive-box"
        aria-label="Archive thread"
        disabled={Boolean(away)}
        loading={archiving.has(target.id)}
        onclick={() => void archive(target)}
        {@attach tooltip("Archive thread", { placement: "bottom" })}
      >
        <span class="hidden lg:inline">Archive</span>
      </Button>
    {/if}
    <ThreadSyncProgress status={view.syncStatus} />
    {#if thread}<div class="max-sm:hidden">
        <DropdownMenu label="Thread actions" placement="bottom-end">
          {#snippet trigger(props)}<IconButton icon="ellipsis-horizontal" label="Thread actions" {...props} />{/snippet}
          <ThreadMenuItems {thread} omit={canArchive ? ["open", "archive"] : ["open"]} />
          <MenuItem icon="magnifying-glass" onselect={onsearch}>Search thread</MenuItem>
        </DropdownMenu>
      </div>{/if}
    {#if workspaceState.models.latest && !worktreeRemoved}
      {@const modelLabel = workspaceState.models.opened ? "Close 3D side panel" : "Show agent’s 3D model"}
      <Button
        size="sm"
        variant="ghost"
        aria-label={modelLabel}
        aria-pressed={workspaceState.models.opened}
        onclick={() => {
          if (workspaceState.models.opened) workspaceState.panelOpen = false;
          else workspaceState.panelMode = "model";
        }}
        {@attach tooltip(modelLabel, { placement: "bottom" })}>3D</Button
      >
    {/if}
    <WorkspaceFilesToggle
      pressed={workspaceState.wide ? workspaceState.filesOpen && workspaceState.panelMode === "files" : undefined}
      onclick={ontogglefiles}
    />
    <IconButton
      size="sm"
      icon="arrows-right-left"
      label={workspaceState.panelOpen && workspaceState.panelMode === "diff" ? "Close diff" : "Open diff"}
      aria-pressed={workspaceState.panelOpen && workspaceState.panelMode === "diff"}
      onclick={() => workspaceState.showPanel("diff")}
    />
    <IconButton
      size="sm"
      icon="computer-desktop"
      label={workspaceState.filesOpen && workspaceState.panelMode === "preview" ? "Close preview" : "Open preview"}
      aria-pressed={workspaceState.filesOpen && workspaceState.panelMode === "preview"}
      onclick={ontogglepreview}
    />
  {/snippet}
</TopBar>
