import { policyReports, policyReviewText } from "@canopy/client-state/failure-presentation";
import { providerLoginCommand } from "@canopy/domain/provider-accounts";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { Provider, ProviderProfileKind, ui, type Item } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { FeedAnchorCell, FeedAnchorProvider, useFeedAnchor } from "../../ui/feed-anchor";
import { useMotion } from "../../ui/motion";
import { ArrivingCell, useArrivals } from "../../ui/MotionViews";
import { styles } from "../../ui/theme";
import { TimelineList } from "../composer/TimelineList";
import type { useFloatingComposer } from "../composer/useFloatingComposer";
import { TimelineDirectoryProvider, type TimelineDirectory } from "../timeline/directory";
import { TimelineTurn, type TurnContext } from "../timeline/TimelineTurn";
import { newDays } from "./thread-turns";
import {
  loadedTimelineRows,
  TimelineEntries,
  timelineRowKey,
  timelineRows,
  type TimelineRow,
} from "./timeline-entries";
import { StandaloneMessageView } from "../timeline/TimelineBodyRow";
import type { ThreadState } from "./ThreadScreen";
import { mobileFeedLayout } from "../settings/client-diagnostics";
import {
  ThreadScrollItems,
  ThreadScrollParent,
  ThreadScrollTarget,
  ThreadScrollHighlight,
} from "../../ui/thread-scroll-items";
import { useThreadScrollMemory } from "./useThreadScrollMemory";
import { useProjectMessageJump } from "./project-message-jump";
import { useThreadHistoryScroll } from "./useThreadHistoryScroll";
import { RewindGroup, useRewindTimeline } from "./rewind-timeline";
import { useThreadSeen } from "./useThreadSeen";
import { TimelineSendProvider } from "./ContinueWith";
import type { NoticeState } from "@canopy/domain/turn-notices";
import { hasInitialMessage, ThreadPreparationRow } from "../new-thread/ThreadPreparationRow";
import { usePreparationAnchor } from "../new-thread/usePreparationAnchor";
import { useThreadTimelineStyle } from "./timeline-layout";
import { TimelineLookup } from "./timeline-lookup";
import { TimelineHead, TimelineTail } from "./ThreadTimelineChrome";

/** What the timeline's items look up: other threads, items, deliveries, and its tasks by their command. */
function useTimelineData(state: ThreadState) {
  const threads = useOverviewThreadStore();
  const { workers } = useOverview();
  const { snapshot, thread } = state;

  const worker = workers.find((w) => w.id === thread?.workerId);

  const instance = worker?.providerInstances.find(
    (i) => i.harness === thread?.provider && i.id === (thread.providerProfileId || "native"),
  );

  const proxy = instance?.kind === ProviderProfileKind.CLIPROXYAPI;

  const loginCommand =
    thread?.provider === Provider.ANTIGRAVITY
      ? providerLoginCommand("antigravity", instance?.account, worker?.os ?? "")
      : "";

  const canQuote = state.requests.quoting
    ? state.requests.quotePending
    : !state.blocked && thread?.import?.mode !== "history" && !state.draftLocked;

  const addQuote = canQuote ? state.addQuote : undefined;
  const quoteAction = useRef(addQuote);
  const quote = useCallback((value: ui.Quote) => quoteAction.current?.(value), []);
  const editAction = useRef(state.rewind.open);
  useLayoutEffect(() => {
    quoteAction.current = addQuote;
    editAction.current = state.rewind.open;
  }, [addQuote, state.rewind.open]);
  const editFrom = useCallback((turn: ui.Turn) => editAction.current(turn), []);
  const away = state.home.away;
  const { foldChoices, groupChoices } = state.view;

  const [lookup] = useState(() => new TimelineLookup());
  lookup.sync(snapshot, state.turns, thread);

  const currentId = thread?.id ?? "";

  const canEdit = Boolean(
    !away &&
    !state.requests.quoting &&
    thread?.runtime === "worker" &&
    thread.provider !== Provider.ANTIGRAVITY &&
    thread.provider !== Provider.ACP &&
    !thread.spawnedByAgent &&
    !thread.scheduleId &&
    !thread.archivedAt &&
    !thread.rewindPending &&
    !thread.worktree?.removedAt,
  );

  const readOnly = away || !thread || Boolean(thread.archivedAt || thread.deletedAt || thread.worktree?.removedAt);
  const provider = thread?.provider;

  const directory = useMemo<TimelineDirectory>(
    () => ({
      currentId,
      quote: canQuote ? quote : undefined,
      editFrom: canEdit ? editFrom : undefined,
      readOnly,
      subscribeThreads: threads.subscribe,
      thread: (id) => threads.thread(id) ?? (id === lookup.thread?.id ? lookup.thread : undefined),
      item: (id) => lookup.item(id),
      quoteTime: (id) => lookup.quoteTime(id),
      content: (id) => lookup.content(id),
      delivery: (callId) => lookup.delivery(callId),
      queuedFallback: (turnId) => lookup.queuedFallback(turnId),
    }),
    [currentId, canQuote, quote, canEdit, editFrom, readOnly, threads, lookup],
  );

  const context = useMemo<TurnContext>(
    () => ({
      provider,
      loginCommand,
      proxy,
      foldChoices,
      groupChoices,
    }),
    [provider, loginCommand, proxy, foldChoices, groupChoices],
  );

  const pausedId = thread?.policyPausedTurnId;
  const turns = pausedId ? snapshot?.turns : undefined;
  const { steers } = lookup;

  const review = useMemo(
    () => (pausedId && turns ? policyReviewText(turns, steers, pausedId) : ""),
    [turns, steers, pausedId],
  );

  const earlier =
    pausedId && !review && (snapshot?.historyHasMore || snapshot?.historyItemsHasMore) ? state.history : undefined;

  const { lockedTurnId } = state;

  const contextFor = useMemo(() => {
    const locked = { ...context, locked: true };

    const paused = turns
      ? { ...context, policyReview: { text: review, earlier, reports: policyReports(turns) } }
      : context;

    return (turn: TimelineRow) => {
      if ("item" in turn || turn.inherited || turn.rewindId) return context;

      if (turn.id === lockedTurnId) return locked;

      return turn.id === pausedId ? paused : context;
    };
  }, [context, review, earlier, pausedId, turns, lockedTurnId]);

  return { directory, contextFor, lookup };
}

/** Native anchoring/follow-state changes may update the list wrapper without rendering unchanged turns. */
const TimelineCell = memo(
  function TimelineCell({
    row,
    entries,
    notices,
    steers,
    tasks,
    context,
    directory,
    newDay,
    historical,
    highlight,
    entering,
  }: {
    row: TimelineRow;
    entries: readonly ui.TimelineItem[];
    notices: readonly (ui.ThreadNotice & NoticeState)[];
    steers: readonly ui.Steer[];
    tasks: ReadonlyMap<string, Item>;
    context: TurnContext;
    directory: TimelineDirectory;
    newDay: ui.Turn["startedAt"];
    historical: boolean;
    highlight: string | undefined;
    entering: ReturnType<typeof useMotion>["rise"]["entering"];
  }) {
    const sourceId = row.fromThreadId || directory.currentId;
    const cellDirectory = useMemo(() => ({ ...directory, sourceId }), [directory, sourceId]);

    return (
      <ArrivingCell entering={entering}>
        <TimelineDirectoryProvider value={cellDirectory}>
          <ThreadScrollParent.Provider value={timelineRowKey(row)}>
            <ThreadScrollHighlight.Provider value={highlight}>
              {"item" in row ? (
                <StandaloneMessageView row={row} newDay={newDay} />
              ) : (
                <TimelineTurn
                  turn={row}
                  entries={entries}
                  notices={notices}
                  steers={steers}
                  tasks={tasks}
                  context={context}
                  newDay={Boolean(newDay)}
                  historical={historical}
                />
              )}
            </ThreadScrollHighlight.Provider>
          </ThreadScrollParent.Provider>
        </TimelineDirectoryProvider>
      </ArrivingCell>
    );
  },
  // Entrance presets only apply on mount; consuming an arrival must not render settled history again.
  (before, after) =>
    before.row === after.row &&
    before.entries === after.entries &&
    before.notices === after.notices &&
    before.steers === after.steers &&
    before.tasks === after.tasks &&
    before.context === after.context &&
    before.directory === after.directory &&
    before.newDay === after.newDay &&
    before.highlight === after.highlight &&
    before.historical === after.historical,
);

const EMPTY_ENTRIES: readonly ui.TimelineItem[] = [];

export function releasePreparation(creation: ThreadState["creation"]) {
  if (creation) creation.preparationAnchor = undefined;
}

function useTimelineListModel(state: ThreadState, composer: ReturnType<typeof useFloatingComposer<TimelineRow>>) {
  const { turns, following, snapshot } = state;
  // Voice-only threads have no prompt to stage. Speech can arrive before any numbered turn.
  const creation = state.creation && hasInitialMessage(state.creation) ? state.creation : undefined;
  const first = turns.find((turn) => turn.ordinal > 0);
  const staging = first ? undefined : creation;
  const initial = Boolean(creation && !turns.some((turn) => turn.ordinal > 1));
  const contentStyle = useThreadTimelineStyle(initial, composer.height);

  const [contentOffset] = useState(() =>
    creation?.preparationAnchor ? { x: 0, y: following.initialOffset } : undefined,
  );

  const { directory, contextFor, lookup } = useTimelineData(state);
  const anchor = useFeedAnchor(following);
  const rewind = useRewindTimeline(turns);

  const [entryIndex] = useState(() => new TimelineEntries());
  const boundary = lookup.historyBoundary();

  const { latestFirst, days, entries, parents } = useMemo(() => {
    const items = snapshot?.items ?? EMPTY_ENTRIES;
    const { rows: all, parents } = timelineRows(rewind.shown, items);
    const entries = entryIndex.build(items, parents);
    const rows = loadedTimelineRows(all, entries, boundary);
    const days = newDays(rows, entries);

    return { latestFirst: staging ? [] : [...rows].reverse(), days, entries, parents };
  }, [rewind.shown, snapshot?.items, boundary, staging, entryIndex]);

  const memory = useThreadScrollMemory(
    state.id,
    latestFirst,
    parents,
    Boolean(snapshot && !staging),
    following,
    composer.listProps.onScroll,
    composer.restoreReading,
    Boolean(creation?.preparationAnchor),
  );

  const jump = useProjectMessageJump(state, latestFirst, parents, memory, composer.restoreReading);
  const positioned = memory.positioned && !jump.pending;
  useThreadSeen(state, positioned);
  const canPage = positioned && state.threadVisible && state.stream.connection === "live";

  const onScroll = useThreadHistoryScroll(memory.onScroll, () => {
    if (canPage && !following.anchoring.get()) void state.history.load();
  });

  const preparation = usePreparationAnchor(initial ? creation : undefined, following, onScroll, Boolean(staging));
  const visible = staging || memory.positioned || (creation && !memory.target);

  useEffect(() => {
    if (!initial || jump.pending) releasePreparation(creation);

    return () => releasePreparation(creation);
  }, [creation, initial, jump.pending]);

  const rowKeys = useMemo(() => latestFirst.map(timelineRowKey), [latestFirst]);
  const arrival = useArrivals(rowKeys, Boolean(snapshot), { newestFirst: true });

  // Platform notes about CI checks are not messages waiting to join the turn.
  const steering = useMemo(
    () => snapshot?.steers.filter((s) => ["pending", "accepted"].includes(s.status) && s.prChecks.length === 0) ?? [],
    [snapshot?.steers],
  );

  return {
    staging,
    contentStyle,
    contentOffset,
    directory,
    contextFor,
    lookup,
    anchor,
    rewind,
    latestFirst,
    memory,
    jump,
    canPage,
    preparation,
    visible,
    arrival,
    days,
    entries,
    steering,
  };
}

export function ThreadTimeline({
  state,
  composer,
}: {
  state: ThreadState;
  composer: ReturnType<typeof useFloatingComposer<TimelineRow>>;
}) {
  const { turns, following, snapshot, creation } = state;
  const model = useTimelineListModel(state, composer);
  const { staging, directory, contextFor, lookup, rewind, entries, days, arrival, preparation, memory } = model;
  const snapshotThreadId = snapshot?.thread?.id;
  const { highlight } = model.jump;

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      preparation.onLayout(event);
      memory.restore();

      if (snapshotThreadId) mobileFeedLayout(snapshotThreadId);
    },
    [preparation, memory, snapshotThreadId],
  );

  const handleContentSizeChange = useCallback(
    (width: number, height: number) => {
      preparation.onContentSizeChange(width, height);
      memory.restore();

      if (snapshotThreadId) mobileFeedLayout(snapshotThreadId);
    },
    [preparation, memory, snapshotThreadId],
  );

  const listStyle = useMemo(() => [styles.fill, { opacity: model.visible ? 1 : 0 }], [model.visible]);

  const renderItem = useCallback(
    ({ item, index }: { item: TimelineRow; index: number }) => {
      const key = timelineRowKey(item);
      const turn = "item" in item ? undefined : item;

      const cell = (
        <TimelineCell
          row={item}
          entries={entries.get(key) ?? EMPTY_ENTRIES}
          notices={lookup.noticesFor(turn?.id ?? "")}
          steers={lookup.steers}
          tasks={lookup.tasks}
          context={contextFor(item)}
          directory={directory}
          newDay={days.get(item)}
          historical={index !== 0}
          highlight={highlight?.parent === key ? highlight.row : undefined}
          entering={creation && turn?.ordinal === 1 ? undefined : arrival(key)}
        />
      );

      return turn ? (
        <RewindGroup turn={turn} turns={turns} rewind={rewind} actions={state.rewind} readOnly={directory.readOnly}>
          {cell}
        </RewindGroup>
      ) : (
        cell
      );
    },
    [turns, rewind, state.rewind, directory, entries, lookup, contextFor, days, creation, arrival, highlight],
  );

  const listEmpty = useMemo(() => (staging ? <ThreadPreparationRow job={staging} /> : undefined), [staging]);

  const listFooter = (
    <TimelineHead
      ready={model.canPage}
      snapshot={snapshot}
      history={state.history}
      hasTurns={model.latestFirst.length > 0}
      archived={state.archived}
      staging={Boolean(staging)}
    />
  );

  const listHeader = useMemo(
    () => <TimelineTail notices={lookup.looseNotices} steers={model.steering} staging={staging} />,
    [lookup.looseNotices, model.steering, staging],
  );

  return (
    <TimelineSendProvider state={state}>
      <TimelineDirectoryProvider value={directory}>
        <ThreadScrollItems.Provider value={memory.items}>
          <ThreadScrollTarget.Provider value={memory.target}>
            <FeedAnchorProvider value={model.anchor}>
              <TimelineList
                {...composer.listProps}
                // Each cell can mount a whole turn of Markdown and tools. Keep the scroll window, fill it in smaller batches.
                initialNumToRender={4}
                maxToRenderPerBatch={3}
                CellRendererComponent={FeedAnchorCell}
                contentOffset={model.contentOffset}
                onScroll={preparation.onScroll}
                onTouchStart={model.jump.pending ? model.jump.cancel : preparation.onTouchStart}
                onScrollToIndexFailed={
                  model.jump.pending
                    ? ({ index, averageItemLength }) =>
                        following.list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
                    : memory.onScrollToIndexFailed
                }
                onViewableItemsChanged={memory.onViewableItemsChanged}
                composerInset={following.composerInset}
                followingEnd={following.atBottom}
                onLayout={handleLayout}
                onContentSizeChange={handleContentSizeChange}
                data={model.latestFirst}
                keyExtractor={timelineRowKey}
                style={listStyle}
                contentContainerStyle={model.contentStyle}
                maintainVisibleContentPosition={preparation.maintainVisibleContentPosition}
                keyboardShouldPersistTaps="handled"
                // Inverted: the footer is the top of the feed, the header sits under the latest turn.
                ListEmptyComponent={listEmpty}
                ListFooterComponent={listFooter}
                // A turn that arrives (a sent or queued message) fades in; one that only scrolls into view does not, and
                // neither do the rows it mounts with. Later rows inside it animate themselves (TimelineTurn).
                renderItem={renderItem}
                ListHeaderComponent={listHeader}
              />
            </FeedAnchorProvider>
          </ThreadScrollTarget.Provider>
        </ThreadScrollItems.Provider>
      </TimelineDirectoryProvider>
    </TimelineSendProvider>
  );
}
