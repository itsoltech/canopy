<script lang="ts">
  import { dev } from "$app/env";
  import { provideThreadFindings } from "#lib/features/bot-rooms/finish-findings.svelte.ts";
  import { ItemStatus, type Item, type ui } from "@canopy/contracts";
  import { guideTimeline } from "#lib/features/explore/guide-targets.ts";
  import AgentPreviewMini from "#lib/features/preview/AgentPreviewMini.svelte";
  import { AutomaticPreview } from "#lib/features/preview/automatic-preview.svelte.ts";
  import { devicePreferences as device } from "#lib/features/settings/device-preferences.svelte.ts";
  import type { provideThreadOutput } from "#lib/features/threads/background-output.ts";
  import type { BackgroundEntry } from "#lib/features/threads/background-tasks.ts";
  import { feedEstimate, feedGroup, feedInserted, type FeedRow } from "#lib/features/threads/feed.ts";
  import type { createItemReveal } from "#lib/features/threads/item-reveal.svelte.ts";
  import type { QueueState } from "#lib/features/threads/queue/queue-state.svelte.ts";
  import TurnRail from "#lib/features/threads/rail/TurnRail.svelte";
  import { railTurns } from "#lib/features/threads/rail/turn-rail.ts";
  import type { ThreadRewind } from "#lib/features/threads/rewind-state.svelte.ts";
  import type { Subagent } from "#lib/features/threads/subagents/subagents.ts";
  import type { SummaryLayout } from "#lib/features/threads/summary/summary-layout.svelte.ts";
  import ThreadSummary from "#lib/features/threads/summary/ThreadSummary.svelte";
  import type { workHistoryReader } from "#lib/features/threads/thread-feed-effects.svelte.ts";
  import type { ThreadPageActions } from "#lib/features/threads/thread-page-actions.svelte.ts";
  import type { threadScrollMemory } from "#lib/features/threads/thread-scroll-memory.svelte.ts";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import type { ThreadTree } from "#lib/features/threads/thread-tree.ts";
  import type { ThreadMemory } from "#lib/features/threads/thread-views.ts";
  import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
  import GrowIn from "#lib/shared/ui/GrowIn.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import { provideFeedViewportHeight, type FeedViewport } from "#lib/shared/ui/virtual/viewport.ts";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import { feedRowKey } from "#lib/shared/ui/virtual/feed-keys.ts";
  import { provideModelPreviews } from "./items/message-models.ts";
  import BackgroundTasksChip from "./BackgroundTasksChip.svelte";
  import WatchdogsChip from "./WatchdogsChip.svelte";
  import type { ComposerFold } from "./composer-fold.svelte.ts";
  import FeedRowView from "./FeedRowView.svelte";
  import ThreadFeedFooter from "./ThreadFeedFooter.svelte";
  import ThreadFeedTop from "./ThreadFeedTop.svelte";
  import ThreadPanel from "./ThreadPanel.svelte";
  import TimelineSkeleton from "./TimelineSkeleton.svelte";
  import { provideTurnFollowUps } from "../turn-follow-ups.svelte.ts";

  /**
   * A thread's timeline tab: its summary with Thread details (and the agent's Preview), the turn rail, and the
   * virtualized feed ending in the composer.
   */
  let {
    threadId,
    thread,
    tree,
    parent,
    worker,
    view,
    memory,
    away,
    worktreeRemoved,
    closed,
    working,
    preparing,
    preparationRequestId,
    workspaceState,
    summary,
    actions,
    rows,
    scrollMemory,
    composer,
    workHistory,
    items,
    subagents,
    queue,
    rewind,
    backgroundTasks,
    openOutput,
    showArtifact,
    onreveal,
    ontogglehistory,
    onready,
    feed = $bindable(),
    atEnd = $bindable(),
    region = $bindable(),
    footerElement = $bindable(),
  }: {
    threadId: string;
    thread: ui.Thread | undefined;
    tree: ThreadTree | undefined;
    parent: ui.Thread | undefined;
    worker: ui.Worker | undefined;
    view: ThreadState;
    memory: ThreadMemory;
    /** Why the thread's computer is away (read-only meanwhile). */
    away: string | undefined;
    worktreeRemoved: boolean;
    closed: boolean;
    working: boolean;
    /** The creation scene still covers the thread. */
    preparing: boolean;
    preparationRequestId: string | undefined;
    workspaceState: ThreadWorkspace;
    summary: SummaryLayout;
    actions: ThreadPageActions;
    rows: FeedRow[];
    scrollMemory: ReturnType<typeof threadScrollMemory>;
    composer: ComposerFold;
    workHistory: ReturnType<typeof workHistoryReader>;
    items: Map<string, Item>;
    subagents: readonly Subagent[];
    queue: QueueState;
    rewind: ThreadRewind;
    backgroundTasks: readonly BackgroundEntry[];
    openOutput: ReturnType<typeof provideThreadOutput>;
    showArtifact: ReturnType<typeof createItemReveal>["showArtifact"];
    /** Shows an item of the timeline (an advisor consultation). */
    onreveal: (itemId: string) => void;
    /** Opens or folds the inherited history. */
    ontogglehistory: () => void;
    /** The feed shows its first snapshot. */
    onready: () => void;
    feed?: ReturnType<typeof VirtualFeed<FeedRow>>;
    /** The composer and reading position follow the thread's timeline. */
    atEnd?: boolean;
    /** The timeline tab: quotes reveal their source inside it. */
    region?: HTMLElement;
    /** The sticky part at the feed's bottom (waiting cards, goal, composer). */
    footerElement?: HTMLElement;
  } = $props();

  provideThreadFindings(() => (thread && !thread.nodeId && !thread.archivedAt ? thread.projectId : undefined));

  const fileTab = $derived(workspaceState.current);

  // The feed already leaves room for its fade. Keep more of the reply visible above a tall composer.
  const footerMargin = $derived((summary.areaSize[0]?.blockSize ?? 0) < 46 * summary.space.rem ? 8 : 40);

  const previews = $state({
    active: "",
    reveal(element: HTMLElement) {
      const key = feedRowKey(element);

      if (!key) return;
      element.scrollIntoView({ block: "nearest", behavior: "instant" });
      feed?.keep(key);
    },
  });

  provideModelPreviews(previews);

  $effect(() => {
    if (fileTab || workspaceState.models.opened) previews.active = "";
  });

  const automaticPreview = new AutomaticPreview(() => view);

  const previewOpen = $derived(
    (workspaceState.panelMode === "preview" && workspaceState.panelOpen) || workspaceState.previewTabActive,
  );

  provideTurnFollowUps(() => ({ view, worker, workspace: workspaceState, actions, previewOpen }));

  const showMiniPreview = $derived(
    Boolean(automaticPreview.selection) &&
      !previewOpen &&
      automaticPreview.workerId === worker?.id &&
      !worktreeRemoved &&
      !thread?.archivedAt &&
      !thread?.deletedAt,
  );

  const turnsOnRail = $derived(railTurns(rows));

  const cardSpace = $derived(
    summary.docked && !summary.card && !showMiniPreview ? `calc(${summary.pillWidth}px + 2rem)` : undefined,
  );

  let feedViewport = $state<FeedViewport>({ start: 0, end: 0, height: 0 });

  provideFeedViewportHeight(() => feedViewport.height);

  const runningBackgroundTasks = $derived(
    backgroundTasks.filter((entry) => entry.item.status === ItemStatus.IN_PROGRESS),
  );

  /**
   * A manual toggle always keeps its header on screen, including the latest turn while following the end.
   */
  function keepToggled(rowKey: string) {
    feed?.keep(rowKey, { unfold: true });
  }

  // The first history snapshot invalidates the artifact index. Give it a head start on a cold open,
  // but leave the independent index available if the watch stalls or fails.
  let timeoutThread = $state("");
  const waitForHistory = $derived(!view.loaded && view.connection === "connecting" && timeoutThread !== threadId);

  $effect(() => {
    if (!waitForHistory) return;
    const id = threadId;
    const timer = setTimeout(() => (timeoutThread = id), 250);

    return () => clearTimeout(timer);
  });
</script>

<div
  id={fileTab ? undefined : "workspace-content"}
  role="tabpanel"
  aria-label="Thread"
  class="absolute inset-0 grid min-h-0 grid-rows-[auto_minmax(0,1fr)] pl-(--chat-area-start) [--chat-area-start:0px] md:[--chat-area-start:--spacing(9)]"
  class:invisible={Boolean(fileTab)}
  inert={Boolean(fileTab)}
  bind:this={region}
  bind:borderBoxSize={summary.areaSize}
  data-guide-timeline
  data-probe-thread={dev ? threadId : undefined}
  {@attach guideTimeline(() => feed?.jumpToLatest())}
  data-chat-placement
  data-chat-card={summary.card || (summary.docked && showMiniPreview) || undefined}
  data-chat-pill-only={(device.view.threadPanelCollapsed && !showMiniPreview) || undefined}
  data-chat-settling={(summary.settling && !showMiniPreview) || undefined}
>
  <span
    aria-hidden="true"
    class="pointer-events-none invisible absolute h-px w-(--chat-area-start)"
    bind:borderBoxSize={summary.railSize}
  ></span>
  <div class="grid min-w-0 justify-items-end">
    {#if thread && !window.canopyConversation}<ThreadSummary
        {thread}
        {tree}
        floating={summary.floating}
        docked={summary.docked}
        bind:pillWidth={summary.pillWidth}
        preview={showMiniPreview ? miniPreview : undefined}
        children={threadPanel}
      />{/if}
  </div>
  {#key threadId}
    {#if turnsOnRail.length >= 3}
      <div class="absolute inset-y-6 left-1 z-20 w-8 max-md:hidden">
        <TurnRail
          turns={turnsOnRail}
          viewport={feedViewport}
          onjump={(row) => {
            void feed?.scrollToRow(row, { align: "start", smooth: true });
          }}
        />
      </div>
    {/if}
    {#if device.viewLoaded}<VirtualFeed
        bind:this={feed}
        bind:atEnd
        {cardSpace}
        sidebarWidth={workspaceState.sidebarWidth}
        footerFit={{ fold: composer.footer, margin: footerMargin }}
        {rows}
        {scrollMemory}
        sizes={memory.sizes}
        hidden={Boolean(fileTab)}
        loading={!view.loaded || preparing}
        ready={scrollMemory.prepared}
        key={(row: FeedRow) => row.key}
        group={feedGroup}
        estimate={feedEstimate}
        inserted={feedInserted}
        label="Timeline"
        {onready}
        busy={working}
        onreaderscroll={(scroll) => composer.scroll(scroll)}
        onreaderscrollend={() => composer.rest()}
        onlatest={() => {
          if (!window.canopyConversation) composer.expand();
        }}
        onviewport={(viewport) => {
          feedViewport = viewport;
        }}
      >
        {#snippet placeholder()}
          {#if !view.loaded}<TimelineSkeleton />{/if}
        {/snippet}
        {#snippet top()}
          <ThreadFeedTop {view} {thread} {parent} {worker} {closed} empty={rows.length === 0} />
        {/snippet}
        {#snippet row(row: FeedRow)}
          <FeedRowView
            {row}
            onhistory={() => {
              feed?.keep(row.key);
              void workHistory.show(row.key);
            }}
            lockedTurnId={view.lockedTurnId}
            historyLoading={view.history.loading}
            historyError={view.history.error}
            ontoggle={ontogglehistory}
            onwork={(fold, rowKey) => {
              keepToggled(rowKey);
              memory.folds.toggle(fold);
            }}
            ongroup={(key, rowKey) => {
              keepToggled(rowKey);
              memory.folds.toggleGroup(key);
            }}
          />
        {/snippet}
        {#snippet footerAccessory()}
          {#if runningBackgroundTasks.length > 0 || view.activeWatchdogs.length > 0}
            <div class="flex flex-wrap items-center gap-1.5">
              {#if runningBackgroundTasks.length > 0}
                <GrowIn overlay>
                  <BackgroundTasksChip tasks={runningBackgroundTasks} onjump={(task) => openOutput(task.id)} />
                </GrowIn>
              {/if}
              {#if view.activeWatchdogs.length > 0}
                <GrowIn overlay>
                  <WatchdogsChip
                    {threadId}
                    watchdogs={view.activeWatchdogs}
                    onupdate={(watchdog) => view.upsertWatchdog(watchdog)}
                  />
                </GrowIn>
              {/if}
            </div>
          {/if}
        {/snippet}
        {#snippet footer()}
          <div
            class="grid grid-cols-1 pt-2"
            data-composer-moving={composer.footer === "moving" || undefined}
            bind:this={footerElement}
          >
            <ThreadFeedFooter
              {view}
              {thread}
              {parent}
              {worker}
              {away}
              {worktreeRemoved}
              {items}
              {subagents}
              {queue}
              {composer}
              {rewind}
              {actions}
              {working}
              {closed}
              {preparationRequestId}
              {onreveal}
            />
          </div>
        {/snippet}
      </VirtualFeed>{/if}
  {/key}
</div>

{#snippet miniPreview()}
  {#if automaticPreview.selection}
    {#key automaticPreview.turnId}
      <AgentPreviewMini
        {threadId}
        {worker}
        tool={automaticPreview.selection.tool}
        target={automaticPreview.selection.target}
        activityId={automaticPreview.admissionId}
        settled={automaticPreview.settled}
        active={showMiniPreview && !fileTab}
        minimized={automaticPreview.minimized}
        offline={away ?? ""}
        onminimize={() => (automaticPreview.minimized = !automaticPreview.minimized)}
        onexpand={(target) => {
          const selection = automaticPreview.selection;
          if (selection) workspaceState.openPreview({ ...selection, target }, automaticPreview.workerId);
        }}
      />
    {/key}
  {/if}
{/snippet}

{#snippet threadPanel(closeOverlay: () => void)}
  {#if thread && tree}
    <ThreadPanel
      onworktree={actions.manageWorktree}
      {thread}
      {tree}
      {worker}
      schedules={view.upcomingSchedules}
      syncStatus={view.syncStatus}
      {backgroundTasks}
      watchdogs={view.watchdogs}
      onwatchdogchange={(watchdog) => view.upsertWatchdog(watchdog)}
      {items}
      onbackground={openOutput}
      onshowartifact={waitForHistory
        ? undefined
        : (item) => {
            closeOverlay();
            void showArtifact(item);
          }}
      onschedule={actions.canSchedule ? actions.openSchedule : undefined}
      onschedulechange={(schedule) => view.upsertSchedule(schedule)}
      secrets={view.secrets}
      onsecretchange={(secret) => view.upsertSecret(secret)}
      onnewside={actions.canBranch ? actions.openSide : undefined}
    />
  {:else}<Skeleton class="h-72 rounded-2xl" />{/if}
{/snippet}
