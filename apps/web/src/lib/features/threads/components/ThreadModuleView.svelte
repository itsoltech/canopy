<script lang="ts">
  import type { Item, ui } from "@canopy/contracts";
  import type { WorkspaceModuleTarget } from "@canopy/domain/workspace-modules";
  import PullRequestPanel from "#lib/features/github/PullRequestPanel.svelte";
  import type { BackgroundEntry } from "#lib/features/threads/background-tasks.ts";
  import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
  import WorkspacePreview from "#lib/features/workspace/WorkspacePreview.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import BackgroundTaskDialog from "./BackgroundTaskDialog.svelte";

  /** A thread's workspace tab other than the timeline: Preview, the diff, a pull request or a task's output. */
  let {
    target,
    workspaceState,
    threadId,
    thread,
    worker,
    away,
    worktreeRemoved,
    closed,
    backgroundTasks,
    items,
  }: {
    target: WorkspaceModuleTarget;
    workspaceState: ThreadWorkspace;
    threadId: string;
    thread: ui.Thread | undefined;
    worker: ui.Worker | undefined;
    /** Why the thread's computer is away (read-only meanwhile). */
    away: string | undefined;
    worktreeRemoved: boolean;
    closed: boolean;
    backgroundTasks: readonly BackgroundEntry[];
    items: ReadonlyMap<string, Item>;
  } = $props();
</script>

{#if worktreeRemoved && (target.module === "preview" || target.module === "diff")}
  <EmptyState title="Worktree removed" description="Continue in a new worktree to access files and Preview." />
{:else if target.module === "preview"}
  <WorkspacePreview state={workspaceState} {worker} offline={away ?? ""} location="tab" active />
{:else if target.module === "diff"}
  {#await import("#lib/features/workspace/WorkspaceDiff.svelte") then module}
    <module.default view={workspaceState.view} disabled={closed} />
  {/await}
{:else if target.module === "pull-requests" && target.resource}
  <PullRequestPanel id={target.resource} {threadId} onclose={() => workspaceState.view.select("thread")} />
{:else if target.module === "tasks" && target.resource}
  {@const task = backgroundTasks.find((entry) => entry.id === target.resource)}
  {#if task && thread}<BackgroundTaskDialog
      embedded
      entry={task}
      threadId={thread.id}
      cwd={thread.cwd}
      source={items.get(task.item.content.value.sourceItemId)}
      onclose={() => workspaceState.view.select("thread")}
    />
  {:else}<EmptyState
      title="Task output is outside the loaded history"
      description="Choose another task in Thread details."
    />{/if}
{:else}<EmptyState title="This tab is no longer available" description="Close it to continue." />{/if}
