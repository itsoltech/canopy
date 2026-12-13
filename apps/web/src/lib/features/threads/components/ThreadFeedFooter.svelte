<script lang="ts">
  import { InteractionKind, type Item, type ui } from "@canopy/contracts";
  import { profileSteerSupport, supportsThreadSteer } from "@canopy/domain/harnesses";
  import { shownTaskList } from "@canopy/domain/task-list";
  import ComputerAwayBar from "#lib/features/computers/ComputerAwayBar.svelte";
  import GoalBar from "#lib/features/goals/GoalBar.svelte";
  import { showsGoal } from "#lib/features/goals/goals.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences as device } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { composerPanelsLabel } from "#lib/features/threads/composer-panels.ts";
  import QueuePanel from "#lib/features/threads/queue/QueuePanel.svelte";
  import type { QueueState } from "#lib/features/threads/queue/queue-state.svelte.ts";
  import type { ThreadRewind } from "#lib/features/threads/rewind-state.svelte.ts";
  import { subagentPresence } from "#lib/features/threads/subagents/subagent-motion.ts";
  import SubagentsPanel from "#lib/features/threads/subagents/SubagentsPanel.svelte";
  import type { Subagent } from "#lib/features/threads/subagents/subagents.ts";
  import TasksPanel from "#lib/features/threads/tasks/TasksPanel.svelte";
  import { composerAvailability } from "#lib/features/threads/thread-availability.ts";
  import { deleteQueued } from "#lib/features/threads/api.ts";
  import type { ThreadPageActions } from "#lib/features/threads/thread-page-actions.svelte.ts";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import GrowIn from "#lib/shared/ui/GrowIn.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import Composer from "./Composer.svelte";
  import type { ComposerFold } from "./composer-fold.svelte.ts";
  import PendingDecisions from "./interactions/PendingDecisions.svelte";
  import ThreadSecretsPanel from "./secrets/ThreadSecretsPanel.svelte";
  import ThreadComposerSlot from "./ThreadComposerSlot.svelte";

  /**
   * The sticky end of a thread's timeline: secrets and decisions waiting for you, then the composer with its goal,
   * tasks, subagents and queue panels above it. What comes and goes above the composer grows in and out (each
   * carries its own gap below).
   */
  let {
    view,
    thread,
    parent,
    worker,
    away,
    worktreeRemoved,
    items,
    subagents,
    queue,
    composer,
    rewind,
    actions,
    working,
    closed,
    preparationRequestId,
    onreveal,
  }: {
    view: ThreadState;
    thread: ui.Thread | undefined;
    parent: ui.Thread | undefined;
    worker: ui.Worker | undefined;
    /** Why the thread's computer is away (read-only meanwhile). */
    away: string | undefined;
    worktreeRemoved: boolean;
    items: Map<string, Item>;
    subagents: readonly Subagent[];
    queue: QueueState;
    composer: ComposerFold;
    rewind: ThreadRewind;
    actions: ThreadPageActions;
    working: boolean;
    closed: boolean;
    /** The thread is still being prepared (its creation request). */
    preparationRequestId: string | undefined;
    /** Shows an item of the timeline (an advisor consultation). */
    onreveal: (itemId: string) => void;
  } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const catalogs = useModelCatalog();

  const canSteer = $derived(
    Boolean(
      thread &&
      !thread.sandboxProfile &&
      !thread.pendingProviderSelection &&
      supportsThreadSteer({
        provider: thread.provider,
        workerSupportsAcpSteer: worker?.acpSteer,
        profileSupportsSteer: profileSteerSupport(
          catalogs.of(thread.workerId),
          thread.provider,
          thread.providerProfileId,
        ),
      }),
    ),
  );

  const advisorConsultation = $derived(
    view.ownEntries.findLast(({ item }) => item.content.case === "advisorConsultation"),
  );

  const tasks = $derived(shownTaskList(view.ownEntries, view.ownTurns, thread?.policyPausedTurnId));
  const composerNote = $derived(composerAvailability(thread, worker, Boolean(away)));

  const waitingStart = $derived(
    worker?.memoryPressure && !view.running
      ? view.ownTurns.find(
          (turn) =>
            turn.trigger === "user" && turn.status === "queued" && turn.dispatched && !turn.withdrawn && !turn.rewindId,
        )
      : undefined,
  );

  async function cancelStart() {
    if (!thread || !waitingStart) return;
    const state = view;
    const turn = await deleteQueued(thread.id, waitingStart.id);

    if (turn) state.upsertTurn(turn);
  }

  const shownGoal = $derived(
    showsGoal(view.goal, device.viewLoaded ? device.view.dismissedGoalIds : undefined) ? view.goal : undefined,
  );

  const panelsLabel = $derived(composerPanelsLabel(queue.rows.length, subagents.length, shownGoal, tasks));
  const queueExpanded = $derived(!thread || !device.view.collapsedQueueThreadIds.includes(thread.id));

  function setQueueExpanded(expanded: boolean) {
    if (!thread || expanded === queueExpanded) return;
    const id = thread.id;
    const collapsed = device.view.collapsedQueueThreadIds;
    device.setView({
      collapsedQueueThreadIds: expanded ? collapsed.filter((entry) => entry !== id) : [...collapsed, id],
    });
  }

  // Keep the tray mounted through the panel's local outro when the last subagent finishes.
  let subagentsPanel = $state<HTMLDivElement>();
</script>

{#if view.secrets.some((s) => s.status === "pending")}
  <GrowIn overlay class="pb-3"
    ><ThreadSecretsPanel
      secrets={view.secrets.filter((s) => s.status === "pending")}
      onchange={(secret) => view.upsertSecret(secret)}
    /></GrowIn
  >
{/if}
{#if view.pending.some((i) => i.kind !== InteractionKind.QUESTION)}
  <GrowIn overlay class="pb-3">
    <div
      class={["grid gap-3 p-px", away && "opacity-60"]}
      role="region"
      aria-label="Waiting for you"
      inert={Boolean(away) || worktreeRemoved}
    >
      <PendingDecisions
        interactions={view.pending.filter((i) => i.kind !== InteractionKind.QUESTION)}
        {items}
        {parent}
      />
    </div>
  </GrowIn>
{/if}
{#snippet composerPanels()}
  {#if thread && shownGoal}
    <div class="t-rise">
      <GoalBar
        goal={shownGoal}
        provider={thread.provider}
        threadId={thread.id}
        disabled={closed}
        compact={composer.compact}
        onchange={(goal) => view.upsertGoal(goal)}
        ondismiss={() => device.dismissGoal(shownGoal.id)}
      />
    </div>
  {/if}
  {#if tasks}
    <div class="t-rise">
      <TasksPanel {tasks} live={working} compact={composer.compact} />
    </div>
  {/if}
  {#if subagents.length > 0}
    <div class="t-rise" bind:this={subagentsPanel} out:subagentPresence>
      <SubagentsPanel {subagents} compact={composer.compact} embedded />
    </div>
  {/if}
  <div inert={Boolean(away) || worktreeRemoved} class={["empty:hidden", away && "opacity-60"]}>
    <QueuePanel
      {queue}
      bind:open={() => queueExpanded, setQueueExpanded}
      compact={composer.compact}
      embedded
      delivery={settings.runningDelivery}
      {canSteer}
      ondelivery={(delivery) => void settings.updateRunningDelivery(delivery)}
    />
  </div>
{/snippet}
{#if thread}
  {#snippet computerStatus()}
    {#if away}<ComputerAwayBar computer={overview.computer(thread.nodeId)} reason={away} />{/if}
  {/snippet}
  <ThreadComposerSlot {thread} {parent} {worker} away={Boolean(away)} compact={composer.compact}>
    <Composer
      editing={queue.editing}
      onsave={(turn, edit) => queue.edit(turn, edit)}
      oncancel={() => (queue.editing = undefined)}
      status={away ? computerStatus : undefined}
      compact={composer.compact}
      {panelsLabel}
      onexpand={(activity) => composer.expand(activity)}
      onfocuschange={(focused) => composer.focus(focused)}
      class="relative"
      top={panelsLabel || subagentsPanel ? composerPanels : undefined}
      questions={view.pending}
      {thread}
      {worker}
      oncancelstart={waitingStart ? cancelStart : undefined}
      running={view.running}
      recoveryQueued={!thread.policyPausedTurnId &&
        view.ownTurns.some((turn) => turn.trigger === "recovery" && turn.status === "queued")}
      runningTurn={view.ownTurns.find((turn) => turn.status === "running")}
      {advisorConsultation}
      onconsultation={(id) => onreveal(id)}
      onturn={(turn) => {
        const current = view.ownTurns.find((entry) => entry.id === turn.id);

        if (current) view.upsertTurn({ ...current, permissionMode: turn.permissionMode });
      }}
      connection={view.composerConnection}
      disabled={closed ||
        Boolean(preparationRequestId) ||
        !view.loaded ||
        Boolean(away) ||
        view.connection === "error" ||
        thread.rewindPending ||
        rewind.busy}
      note={composerNote}
      onpermissions={() => (actions.permissionsOpen = true)}
      onsent={(response) => {
        if (response.turn) view.upsertTurn(response.turn);
        if (response.steer) view.upsertSteer(response.steer);
      }}
      ongoal={actions.canGoal && !actions.openGoal ? () => (actions.goalOpen = true) : undefined}
    />
  </ThreadComposerSlot>
{:else}
  <Skeleton class="h-28 rounded-2xl" />
{/if}
