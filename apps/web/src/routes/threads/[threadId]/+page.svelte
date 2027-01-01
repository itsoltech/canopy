<script lang="ts">
  import { projectNameForTitle, usePageTitle } from "#lib/page-title.svelte.ts";
  import { finishCreationHandoff } from "#lib/features/threads/thread-creation.svelte.ts";
  import ThreadStartingScene from "#lib/features/threads/components/ThreadStartingScene.svelte";
  import { InteractionKind, ui } from "@canopy/contracts";
  import { tick, untrack } from "svelte";
  import { page } from "$app/state";
  import { contributeCommands } from "#lib/features/commands/commands.svelte.ts";
  import { threadCommands } from "#lib/features/threads/thread-commands.ts";
  import CiteLayer from "#lib/features/quotes/CiteLayer.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { backgroundTasks } from "#lib/features/threads/background-tasks.ts";
  import { provideThreadOutput } from "#lib/features/threads/background-output.ts";
  import { ComposerFold } from "#lib/features/threads/components/composer-fold.svelte.ts";
  import { QueueState } from "#lib/features/threads/queue/queue-state.svelte.ts";
  import { retainSubagents, subagentsOf } from "#lib/features/threads/subagents/subagents.ts";
  import { providePageDirectory } from "#lib/features/threads/page-directory.svelte.ts";
  import { ThreadRewind, provideThreadRewind } from "#lib/features/threads/rewind-state.svelte.ts";
  import { retainTree, treeOf } from "#lib/features/threads/thread-tree.ts";
  import { watchProjectMessage } from "#lib/features/threads/project-message-jump.svelte.ts";
  import { createItemReveal } from "#lib/features/threads/item-reveal.svelte.ts";
  import { syncWorkFolds, workHistoryReader } from "#lib/features/threads/thread-feed-effects.svelte.ts";
  import { threadFeedRows } from "#lib/features/threads/thread-feed-rows.svelte.ts";
  import type { FeedRow } from "#lib/features/threads/feed.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import { FileIntake, provideFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import FileDropOverlay from "#lib/features/attachments/FileDropOverlay.svelte";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import { trackSeen } from "#lib/features/threads/seen.svelte.ts";
  import { statusLook } from "#lib/shared/ui/status.ts";
  import { decode } from "#lib/shared/wire.ts";
  import type { PageProps } from "./$types";
  import { ThreadPageActions } from "#lib/features/threads/thread-page-actions.svelte.ts";
  import ThreadTopBar from "#lib/features/threads/components/ThreadTopBar.svelte";
  import GatewayConnectionBanner from "#lib/features/navigation/GatewayConnectionBanner.svelte";
  import ThreadModuleView from "#lib/features/threads/components/ThreadModuleView.svelte";
  import ThreadDialogs from "#lib/features/threads/components/ThreadDialogs.svelte";
  import ThreadTimeline from "#lib/features/threads/components/ThreadTimeline.svelte";
  import { openThreadPageConnection } from "#lib/features/threads/thread-page-connection.svelte.ts";
  import ThreadWatchNotice from "#lib/features/threads/components/ThreadWatchNotice.svelte";
  import ThreadSearch from "#lib/features/threads/components/ThreadSearch.svelte";
  import { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
  import WorkspaceContent from "#lib/features/workspace/WorkspaceContent.svelte";
  import WorkspaceSidePanel from "#lib/features/workspace/WorkspaceSidePanel.svelte";
  import { SummaryLayout } from "#lib/features/threads/summary/summary-layout.svelte.ts";
  import WorkspaceFrame from "#lib/features/workspace/WorkspaceFrame.svelte";
  import type { WorkspaceModuleTarget } from "@canopy/domain/workspace-modules";
  import { devicePreferences as device } from "#lib/features/settings/device-preferences.svelte.ts";

  let { data }: PageProps = $props();
  const threadId = $derived(page.params.threadId ?? "");
  const overview = useOverview();
  const settings = useSettings();
  const workspaceState = new ThreadWorkspace(() => threadId);
  const fileTab = $derived(workspaceState.current);

  const connection = openThreadPageConnection({
    threadId: () => threadId,
    seed: () => (data.thread ? decode(ui.ThreadSchema, data.thread) : undefined),
    overview,
    workspace: workspaceState,
  });

  const memory = $derived(connection.memory);
  const view = $derived(connection.view);
  const thread = $derived(connection.thread);
  const preparationRequestId = $derived(connection.preparationRequestId);
  const handoff = $derived(connection.handoff);
  const worktreeRemoved = $derived(connection.worktreeRemoved);
  const worker = $derived(connection.worker);
  const project = $derived(connection.project);
  const away = $derived(connection.away);

  // The tree and the subagents keep their value while an event elsewhere leaves them unchanged.
  const [keepTree, keepSubagents] = [retainTree(), retainSubagents()];
  const tree = $derived(keepTree(thread ? treeOf(overview.threads, thread) : undefined));

  const rewind = $derived((void threadId, new ThreadRewind()));

  provideThreadRewind(() => rewind);

  $effect(() => {
    const current = rewind;

    return () => current.dispose();
  });

  const threadById = (id: string) => (id === thread?.id ? thread : overview.threads.get(id));

  providePageDirectory(
    () => ({ id: threadId, view, readOnly: Boolean(away) || worktreeRemoved, canFork: actions.canFork }),
    threadById,
    (quote) => revealItem(quote.sourceItemId),
  );

  // The composer folds in step with the reader's scroll, inside the feed's fixed end reserve.
  const composer = $derived.by(() => {
    void threadId;

    return new ComposerFold(() => feedFooter, Boolean(window.canopyConversation));
  });

  $effect(() => {
    const current = composer;

    return () => current.dispose();
  });

  $effect(() => {
    const blocking = view.pending.some(
      (q) => q.kind === InteractionKind.QUESTION && q.status === "pending" && !q.asynchronous,
    );

    composer.update(blocking || Boolean(queue.editing), timeline.atEnd);
  });

  trackSeen(() => ({
    threadId,
    thread: overview.threads.get(threadId) ?? thread,
    rendered: thread,
    showsLatest: !away && !fileTab && view.connection === "live" && Boolean(feed?.showsLatest()),
  }));

  // The subagents its agent started (spawn_thread), live from the thread index: the panel above the composer.
  const subagents = $derived(keepSubagents(thread && tree ? subagentsOf(tree.sides, thread.id) : []));
  const parent = $derived(thread?.parentThreadId ? overview.threads.get(thread.parentThreadId) : undefined);
  const itemsById = $derived(new Map(view.ownEntries.map((e) => [e.id, e.item])));

  const closed = $derived(
    !thread || thread.status === "failed" || thread.status === "archived" || Boolean(away) || worktreeRemoved,
  );

  const working = $derived(!away && view.running && thread?.status !== "waiting_input");

  const timeline = threadFeedRows({
    threadId: () => threadId,
    memory: () => memory,
    view: () => view,
    thread: () => thread,
    composer: () => composer,
    rewind: () => rewind,
    working: () => working,
    creationScroll: () => handoff?.scroll,
    threadTitle: (id) => threadById(id)?.title,
  });

  const folds = $derived(timeline.folds);
  const rows = $derived(timeline.rows);

  let feed = $state<ReturnType<typeof VirtualFeed<FeedRow>>>();

  const workHistory = workHistoryReader(
    () => view,
    () => rows,
    (margin) => (fileTab ? undefined : feed?.nearbyRows(margin)),
  );

  // Queued messages above the composer. The stream delivers the outcome of an admitted steer.
  const queue = $derived.by(() => {
    const state = view;

    return new QueueState(() => ({ threadId, turns: state.queued, steers: state.steers, running: state.running }), {
      turn: (turn) => state.upsertTurn(turn),
    });
  });

  // A ?pr= link opens that pull request in a tab beside the thread.
  const selectedPr = $derived(page.url.searchParams.get("pr") ?? "");

  // The chat column centres on the window between the sidebar and the docked summary (layout.css
  // `data-chat-placement`); the summary docks only where the column keeps its minimum (summary-layout.svelte.ts).
  const summary = new SummaryLayout(workspaceState);

  $effect(() => {
    if (!selectedPr) return;
    untrack(() => workspaceState.view.openModule({ module: "pull-requests", resource: selectedPr }));
  });

  const actions = new ThreadPageActions({
    threadId: () => threadId,
    thread: () => thread,
    tree: () => tree,
    view: () => view,
    away: () => away,
    worktreeRemoved: () => worktreeRemoved,
    closed: () => closed,
    working: () => working,
    textGeneration: () => settings.textGeneration,
    workspace: workspaceState,
  });

  const allBackgroundTasks = $derived(backgroundTasks(view.ownEntries, view.supplementalTasks));

  const openOutput = provideThreadOutput(workspaceState, () => allBackgroundTasks);

  // A quote in a message shows where it came from: its item (in folded work or the inherited history: opened
  // first) scrolls into view and flashes (motion.css `data-flash`).
  let feedRegion = $state<HTMLElement>();

  // The sticky part at the feed's bottom (waiting cards, goal, composer): the Cite button keeps clear of it.
  let feedFooter = $state<HTMLElement>();

  // The goal popover sits on the composer's top edge (looked up when it opens: the slot remounts with the thread).
  const goalAnchor = $derived(
    actions.goalOpen ? (feedFooter?.querySelector<HTMLElement>("[data-thread-composer-slot]") ?? undefined) : undefined,
  );

  const { revealItem, showArtifact } = createItemReveal(
    () => threadId,
    () => ({ view, folds, rewind, rows, feed, region: feedRegion, openHistory: () => (timeline.historyOpen = true) }),
  );

  const positionSearch = watchProjectMessage(
    () => view,
    () => workspaceState.view.select("thread"),
    revealItem,
  );

  syncWorkFolds(() => ({ folds, view, reader: feed, preferences: device.values }));

  $effect.pre(() => {
    const current = rows;
    const expanded = device.values.workToolCalls === "expanded";
    const loaded = view.loaded && device.viewLoaded;

    if (loaded) {
      untrack(
        () => (timeline.historyOpen = timeline.scrollMemory.prepare(current, folds, timeline.historyOpen, expanded)),
      );
    }
  });

  // The thread's actions in the command palette (the same as its menu, plus Interrupt while it works).
  contributeCommands(() => (thread ? threadCommands(thread, actions.commandContext()) : []));

  const blockingQuestions = $derived(view.pending.filter((interaction) => !interaction.asynchronous).length);

  const announcement = $derived(
    thread
      ? `Thread ${statusLook(thread.status).label.toLowerCase()}${blockingQuestions > 0 ? `, ${blockingQuestions} waiting for you` : ""}`
      : "",
  );

  // Files pasted anywhere in the thread (outside a text field) or dropped on it attach to its composer.
  const intake = provideFileIntake(new FileIntake());

  usePageTitle(() => [projectNameForTitle(project), thread?.title || "Thread"]);
</script>

<div class="relative h-full min-h-0">
  {#if handoff}{#key handoff}
      <div class="absolute inset-0 z-30"><ThreadStartingScene job={handoff} /></div>
    {/key}{/if}
  <div
    class="h-full min-h-0"
    class:opacity-0={Boolean(handoff)}
    inert={Boolean(handoff)}
    aria-hidden={handoff ? "true" : undefined}
  >
    <WorkspaceFrame state={workspaceState}>
      <div
        class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
        data-plugin-content-background
        {@attach intake.zone}
      >
        {#if !window.canopyConversation || fileTab}
          <ThreadTopBar
            {thread}
            {project}
            {view}
            {workspaceState}
            {away}
            {worktreeRemoved}
            {working}
            pending={blockingQuestions}
            onsearch={() => (actions.searchOpen = true)}
          />
        {/if}
        <GatewayConnectionBanner />
        <ThreadSearch
          bind:open={actions.searchOpen}
          {view}
          reveal={async (turnId, itemId) => {
            if (itemId) {
              await revealItem(itemId);
              return;
            }
            timeline.historyOpen = true;
            await tick();
            const row = rows.find(
              (row) => row.kind === "timeline" && row.row.kind === "turn-start" && row.row.turn.id === turnId,
            );
            if (row) await feed?.reveal(row.key);
          }}
        />

        {#if thread?.status === "failed" && thread.statusDetail}
          <Alert tone="error" banner title="The thread failed">{thread.statusDetail}</Alert>
        {/if}
        <ThreadWatchNotice {view} departure={overview.gatewayDeparture} />

        <div class="relative flex min-h-0 flex-1 flex-col">
          <ThreadTimeline
            {threadId}
            {thread}
            {tree}
            {parent}
            {worker}
            {view}
            {memory}
            {away}
            {worktreeRemoved}
            {closed}
            {working}
            preparing={connection.preparing}
            {preparationRequestId}
            {workspaceState}
            {summary}
            {actions}
            {rows}
            scrollMemory={timeline.scrollMemory}
            {composer}
            {workHistory}
            items={itemsById}
            {subagents}
            {queue}
            {rewind}
            backgroundTasks={allBackgroundTasks}
            {openOutput}
            {showArtifact}
            onreveal={(id) => void revealItem(id)}
            ontogglehistory={() => (timeline.historyOpen = !timeline.historyOpen)}
            onready={() => {
              positionSearch();
              finishCreationHandoff(handoff, feed, view.ownTurns.length > 0);
            }}
            bind:feed
            bind:atEnd={timeline.atEnd}
            bind:region={feedRegion}
            bind:footerElement={feedFooter}
          />
          <WorkspaceContent
            state={workspaceState}
            module={renderModule}
            unavailable={worktreeRemoved
              ? "This worktree was removed. Continue in a new worktree to edit files."
              : window.canopyConversation
                ? "Open the thread in the main window to edit files."
                : ""}
          />
        </div>
        <FileDropOverlay {intake} />
      </div>

      {#snippet panel(width: number)}
        <WorkspaceSidePanel
          state={workspaceState}
          {threadId}
          {worker}
          offline={away ?? ""}
          unavailable={worktreeRemoved ? "Continue in a new worktree to access files and Preview." : ""}
          root={(thread?.worktree?.path || thread?.cwd || "").split(/[\\/]/).filter(Boolean).at(-1) ?? ""}
          {width}
        />
      {/snippet}
    </WorkspaceFrame>
  </div>
</div>

{#snippet renderModule(target: WorkspaceModuleTarget)}
  <ThreadModuleView
    {target}
    {workspaceState}
    {threadId}
    {thread}
    {worker}
    {away}
    {worktreeRemoved}
    {closed}
    backgroundTasks={allBackgroundTasks}
    items={itemsById}
  />
{/snippet}

<ThreadDialogs {actions} {thread} {tree} {worker} {view} {goalAnchor} />

<p class="sr-only" role="status">{announcement}</p>
<CiteLayer {threadId} root={feedRegion} avoid={feedFooter} />
