<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { headLabel } from "@canopy/domain/git-heads";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { observedCheckoutHead } from "#lib/features/projects/placement.ts";
  import ProjectPicker from "#lib/features/projects/ProjectPicker.svelte";
  import WorkerPicker from "#lib/features/projects/WorkerPicker.svelte";
  import RefPicker from "#lib/features/worktrees/RefPicker.svelte";
  import WorkspaceBranch from "#lib/features/worktrees/WorkspaceBranch.svelte";
  import WorkspacePicker from "#lib/features/worktrees/WorkspacePicker.svelte";
  import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
  import type { NewThreadPermissions } from "#lib/features/threads/new-thread-permissions.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import ComposerAccess from "./ComposerAccess.svelte";
  import ComposerContextRow from "./ComposerContextRow.svelte";
  import NewThreadPermissionPicker from "./NewThreadPermissionPicker.svelte";

  /** Where a new thread runs: its project, worker, workspace and branch, and its permissions. */
  let {
    project,
    workspace,
    worker,
    place,
    permissions,
    workerNote,
    workspaceNote,
    disabled,
    branchBusy = $bindable(),
    onproject,
    onworkspace,
    onfreeze,
  }: {
    project: ProjectChoice;
    workspace: ui.Workspace | undefined;
    worker: ui.Worker | undefined;
    place: WorkspaceDraft;
    permissions: NewThreadPermissions;
    workerNote: string | undefined;
    workspaceNote: string | undefined;
    /** The permissions are locked (sending, or the draft is being moved). */
    disabled: boolean;
    /** A branch switch is in progress: the workspace stays as it is. */
    branchBusy: boolean;
    onproject: (project: ProjectChoice) => void;
    onworkspace: (workspace: ui.Workspace) => void;
    /** Keeps the current placement when the workspace or branch is chosen here. */
    onfreeze: () => void;
  } = $props();

  const overview = useOverview();
  const canReview = $derived(Boolean(workspace && permissions.selected));

  const observedBranch = $derived.by(() => {
    if (!workspace || project?.kind === "scratch" || place.hasWorktreeTarget || place.gitRefs?.currentBranch) return "";

    if (place.refs && !place.gitRefs) return "";
    const observed = observedCheckoutHead(workspace, overview.agentChoiceThreads);

    return observed && (!place.refs || observed.detachedCommit) ? headLabel(observed) : "";
  });
</script>

<ComposerContextRow
  hasWorkspace={Boolean(observedBranch || place.gitRefs || (worker?.worktrees && project.kind !== "scratch"))}
  stackPlacement
  reviewControl={canReview ? review : undefined}
>
  {#snippet permissionControl()}
    <NewThreadPermissionPicker {permissions} {disabled} compact />
  {/snippet}
  {#snippet projectControl()}
    <ProjectPicker
      projects={overview.projectChoices}
      value={project.id}
      onselect={onproject}
      class="w-full max-w-full"
    />
  {/snippet}
  {#snippet computerControl()}
    <div class="flex min-w-0 items-center">
      <WorkerPicker
        {project}
        value={workspace?.id}
        onselect={(next, includeChanges) => {
          onworkspace(next);
          // Copied edits exist only in the checkout. The picker can still select a separate worktree.
          if (includeChanges) place.choose({ kind: "checkout" });
        }}
        {onfreeze}
        locked={disabled || branchBusy}
        warning={workerNote}
        class="min-w-0 flex-1"
      />
    </div>
  {/snippet}
  {#snippet workspaceControl()}
    {#if place.loading}
      <div class="ml-2 w-24 max-w-full" role="status" aria-label="Workspace options" aria-busy="true">
        <Skeleton class="h-4 w-full" />
      </div>
    {:else if place.gitRefs}
      <WorkspacePicker
        choice={place.choice}
        worktrees={place.worktrees}
        disabled={!place.ready || !place.gitRefs}
        onopen={() => void place.refresh()}
        onselect={(choice) => {
          if (branchBusy) return;
          onfreeze();
          place.choose(choice);
        }}
        class="w-full max-w-full"
        note={workspaceNote}
        warning={Boolean(place.error)}
      />
    {:else if workspaceNote}
      <div class="flex min-w-0 items-center">
        <HintIcon label="Workspace information" text={workspaceNote} warning={Boolean(place.error)} />
        {#if place.error && !place.form}
          <Button size="xs" variant="ghost" onclick={() => void place.refresh()}>Retry</Button>
        {/if}
      </div>
    {/if}
  {/snippet}
  {#snippet branchControl()}
    {#if place.gitRefs && place.choice?.kind === "new"}
      <RefPicker
        refs={place.gitRefs}
        branch={place.branch}
        editable={place.ready}
        onselect={(ref) => {
          onfreeze();
          place.chooseBase(ref.name);
        }}
        class="w-full max-w-full"
      />
    {:else if place.gitRefs && workspace && place.choice}
      <WorkspaceBranch
        {place}
        {workspace}
        {worker}
        {observedBranch}
        onbusy={(value) => {
          if (value) onfreeze();
          branchBusy = value;
        }}
      />
    {:else if observedBranch}
      <RefPicker branch={observedBranch} editable={false} />
    {/if}
  {/snippet}
</ComposerContextRow>

{#snippet review()}
  {#if workspace && permissions.selected}
    <ComposerAccess
      {worker}
      model={permissions.selected}
      mode={permissions.mode}
      target={{ project, workspace, place }}
      profile={permissions.sandboxProfile}
      shell={permissions.shellCommand}
    />
  {/if}
{/snippet}
