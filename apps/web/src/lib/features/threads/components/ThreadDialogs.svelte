<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import GoalPopover from "#lib/features/goals/GoalPopover.svelte";
  import ScheduleDialog from "#lib/features/schedules/ScheduleDialog.svelte";
  import type { ThreadPageActions } from "#lib/features/threads/thread-page-actions.svelte.ts";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import type { ThreadTree } from "#lib/features/threads/thread-tree.ts";
  import WorktreeManagement from "#lib/features/worktrees/WorktreeManagement.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import ThreadModelDialog from "./ThreadModelDialog.svelte";
  import ThreadPermissionsDialog from "./ThreadPermissionsDialog.svelte";

  /** The dialogs a thread's actions open: its worktree, model, permissions, goal and a new schedule. */
  let {
    actions,
    thread,
    tree,
    worker,
    view,
    goalAnchor,
  }: {
    actions: ThreadPageActions;
    thread: ui.Thread | undefined;
    tree: ThreadTree | undefined;
    worker: ui.Worker | undefined;
    view: ThreadState;
    /** The goal popover sits on the composer's top edge. */
    goalAnchor: HTMLElement | undefined;
  } = $props();

  // The route can switch threads without remounting its dialogs.
  $effect.pre(() => {
    if (actions.scheduling && actions.scheduling.threadId !== thread?.id) actions.scheduling = undefined;
  });
</script>

{#if thread?.worktree}
  <Dialog bind:open={actions.worktreeDialog} title="Worktree" size="lg">
    {#if actions.worktreeDialog}<WorktreeManagement worktreeId={thread.worktree.id} />{/if}
  </Dialog>
{/if}

{#if thread && tree}
  <ThreadModelDialog bind:open={actions.modelOpen} {thread} {worker} />
  <ThreadPermissionsDialog bind:open={actions.permissionsOpen} {thread} {worker} />
  <GoalPopover
    bind:open={actions.goalOpen}
    anchor={goalAnchor}
    threadId={thread.id}
    provider={thread.provider}
    current={view.goal}
    onset={(goal) => view.upsertGoal(goal)}
  />
  <ScheduleDialog
    bind:open={() => Boolean(actions.scheduling), (open) => !open && (actions.scheduling = undefined)}
    preset={actions.scheduling?.preset}
    threadId={thread.id}
    oncreated={(schedule) => view.upsertSchedule(schedule)}
  />
{/if}
