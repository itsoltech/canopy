import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BackHandler, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { create } from "@bufbuild/protobuf";
import { ConversationSkeleton } from "../../ui/Skeleton";
import { Redirect } from "expo-router";
import { ChatBlurTarget } from "../navigation/ChatBlurTarget";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useLockedTurnId, useThreadSnapshot } from "../../state/thread";
import { Notice } from "../../ui/components";
import { ChatKeyboard } from "../composer/ChatKeyboard";
import { DropZone } from "../attachments/FileIntake";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { ThreadHeader } from "./ThreadHeader";
import { ThreadFinishTimeline } from "../bot-rooms/ThreadFinishTimeline";
import { useFollowingList } from "../../ui/useFollowingList";
import { usePersistentDraft } from "../drafts/usePersistentMessage";
import { isFinishedGoal, takesGoals } from "./GoalSheet";
import { useThreadTray } from "./tray/useThreadTray";
import { ThreadTray } from "./tray/ThreadTray";
import { BackgroundTasksChip, runningTasks } from "./tray/BackgroundTasksChip";
import { ThreadSheets } from "./ThreadSheets";
import { ThreadMiniPreview } from "../preview/ThreadMiniPreview";
import { useComputerHome } from "../computers/presence";
import { splitId } from "@canopy/domain/computers";
import { useFloatingComposer } from "../composer/useFloatingComposer";
import { visibleTurns } from "./thread-turns";
import type { TimelineRow } from "./timeline-entries";
import { compactThreadComposerHeight, threadComposerHeight } from "../composer/geometry";
import { ThreadRequests } from "./ThreadRequests";
import { useComposerConnection } from "./useComposerConnection";
import { useComposerSettings } from "./useComposerSettings";
import { useThreadSend } from "./useThreadSend";
import { useThreadStop } from "./useThreadStop";
import { useMobileOpening } from "../settings/client-diagnostics";
import { threadCacheCurrent } from "@canopy/client-state/thread-warm-set";
import { useDevicePreferences } from "../settings/device-preferences";
import { ThreadWorkspace } from "../models3d/ThreadModels";
import { WorkspaceFile } from "../workspace/WorkspaceFile";
import { VisibilityScope } from "../../ui/viewport";
import { WorkspaceModule } from "../workspace/WorkspaceModule";
import { useThreadReading } from "./useThreadReading";
import { useThreadRewind } from "./useThreadRewind";
import { RewindSheet } from "./RewindSheet";
import { Button } from "../../ui/Button";
import { activeReplySource } from "./reply-suggestions";
import { useThreadCreation } from "../new-thread/useThreadCreation";
import { ThreadComposerDock, type ThreadComposerBridge } from "./ThreadComposerDock";

export type ThreadState = ReturnType<typeof useThreadState>;

function useReplyContext(
  replies: ReturnType<typeof useThreadSend>["replies"],
  replyDisabled: boolean,
  retryDisabled: boolean,
) {
  const sendRef = useRef(replies.send);
  sendRef.current = replies.send;
  const continueRef = useRef(replies.continueTurn);
  continueRef.current = replies.continueTurn;
  const retryRef = useRef(replies.retry);
  retryRef.current = replies.retry;

  return useMemo(
    () => ({
      activeId: replyDisabled ? undefined : replies.activeId,
      send: (itemId: string, text: string) => {
        if (!replyDisabled) sendRef.current(itemId, text);
      },
      continueTurn: replyDisabled
        ? undefined
        : (request: ui.SwitchThreadProviderRequest) => continueRef.current(request),
      unconfirmed: replies.unconfirmed,
      retry: () => retryRef.current(),
      retryDisabled,
    }),
    [replyDisabled, replies.activeId, replies.unconfirmed, retryDisabled],
  );
}

function useDropDraft(bridge: React.RefObject<ThreadComposerBridge | null>) {
  return useMemo(
    () => ({
      get maxFileBytes() {
        return bridge.current?.message.files.maxFileBytes ?? 0;
      },
      addIntake(files: Parameters<ThreadComposerBridge["message"]["files"]["addIntake"]>[0]) {
        bridge.current?.message.files.addIntake(files);
      },
    }),
    [bridge],
  );
}

function useThreadState(id: string) {
  const { session, client, ready, online, threadCache, workspace: store } = useSession();
  const creation = useThreadCreation(id, true);
  const workspace = store.view(id);
  const threadVisible = useSyncExternalStore(store.subscribe, () => workspace.active === "thread");
  const { snapshot, setSnapshot, stream, history, syncStatus, view, locked, previewActivity } = useThreadSnapshot(id);
  const { warming, projects, workers } = useOverview();
  useMobileOpening(
    id,
    Boolean(threadCache?.peek(id)?.thread),
    Boolean(warming?.enabled && threadCacheCurrent(threadCache?.peek(id), warming.head(id))),
  );
  const [details, setDetails] = useState(false);
  const sidebarThread = useOverviewThread(snapshot?.thread ? undefined : id);
  const thread = snapshot?.thread ?? sidebarThread;
  const draft = usePersistentDraft(useMemo(() => create(ui.ComposerDraftTargetSchema, { threadId: id }), [id]));
  // Subscribe only to coarse flags (empty/non-empty, lock, choices) so typing never re-renders the thread screen.
  const screenDraftKey = useSyncExternalStore(draft.subscribe, draft.screenStateKey);
  const hasDraft = screenDraftKey.startsWith("1:");

  const following = useFollowingList<TimelineRow>(
    true,
    hasDraft ? threadComposerHeight : compactThreadComposerHeight,
    creation?.preparationAnchor?.distance,
  );

  const draftLocked = Boolean(draft.locked || draft.reconciling);
  const composerBridge = useRef<ThreadComposerBridge | null>(null);

  const { connection, available } = useComposerConnection(
    `${session?.deviceId}:${id}`,
    online && stream.connection === "live",
  );

  const archived = Boolean(thread?.archivedAt) || thread?.status === "archived";
  const home = useComputerHome(thread?.nodeId || splitId(id).node);
  const worker = workers.find((w) => w.id === thread?.workerId);
  const settings = useComposerSettings(thread, worker, draft, { allowSwitch: true });

  const { send, busy, waiting, error, setError, replies } = useThreadSend({
    id,
    draft,
    bridge: composerBridge,
    connection,
    thread,
    canSteer: settings.canSteer,
    setSnapshot,
    onSend: following.resumeFollowing,
    replySourceId: activeReplySource(snapshot),
  });

  const { stop, stopping } = useThreadStop(id, snapshot, connection, setError);

  const tray = useThreadTray({ id, snapshot, setSnapshot, thread, canSteer: settings.canSteer });

  const turns = useMemo(() => visibleTurns(snapshot), [snapshot]);

  const rewind = useThreadRewind(
    id,
    draft,
    composerBridge,
    busy || replies.unconfirmed || Boolean(thread?.worktree?.removedAt),
    following.resumeFollowing,
  );

  const hardBlocked =
    home.away ||
    !client ||
    !thread ||
    archived ||
    Boolean(thread.deletedAt || thread.worktree?.removedAt || thread.preparationRequestId) ||
    stream.connection === "error";

  const blocked =
    hardBlocked || busy || replies.unconfirmed || !available || rewind.busy || Boolean(thread?.rewindPending);

  const replyDisabled = blocked || !online || stream.connection !== "live" || draftLocked || tray.requests.quoting;

  const retryDisabled =
    hardBlocked ||
    busy ||
    !online ||
    rewind.busy ||
    Boolean(thread?.rewindPending || draftLocked) ||
    stream.connection !== "live";

  const replyContext = useReplyContext(replies, replyDisabled, retryDisabled);

  const addQuote = useCallback((quote: ui.Quote) => composerBridge.current?.quotes.add(quote), []);
  const dropDraft = useDropDraft(composerBridge);

  return {
    id,
    session,
    client,
    ready,
    snapshot,
    lockedTurnId: useLockedTurnId(locked, home.away || worker?.online === false),
    previewActivity,
    creation,
    view,
    busy,
    waiting,
    error,
    setError,
    following,
    details,
    setDetails,
    projects,
    stream,
    history,
    syncStatus,
    thread,
    threadVisible,
    archived,
    worktreeRemoved: Boolean(thread?.worktree?.removedAt),
    worker,
    ...tray,
    settings,
    turns,
    send: (delivery: ui.MessageDelivery, choices?: Parameters<typeof send>[1]) => {
      if (!blocked && !tray.requests.quoting) return send(delivery, choices, settings.target);
    },
    stop,
    stopDisabled: hardBlocked || stopping,
    blocked,
    home,
    draft,
    hasDraft,
    draftLocked,
    composerBridge,
    addQuote: tray.requests.addToAnswer ?? addQuote,
    dropDraft,
    rewind,
    replies: replyContext,
  };
}

function useThreadComposer(state: ThreadState) {
  const { following, hasDraft, creation } = state;

  const composer = useFloatingComposer(
    following,
    false,
    hasDraft ? threadComposerHeight : compactThreadComposerHeight,
    hasDraft,
    state.busy || Boolean(state.draft.pendingSend),
  );

  return {
    ...composer,
    showLatest: () => {
      if (creation) creation.preparationAnchor = undefined;
      composer.showLatest();
    },
  };
}

function useThreadWorkspace(id: string, thread: ui.Thread | undefined) {
  const { workspace: store } = useSession();
  const workspace = useSyncExternalStore(store.subscribe, () => store.view(id));
  useSyncExternalStore(store.subscribe, () => workspace.active);

  useEffect(() => {
    if (thread) store.bindCheckout(workspace, thread);
  }, [store, workspace, thread]);

  useEffect(() => {
    store.touch(workspace);

    return () => workspace.currentFile?.document.cancel();
  }, [store, workspace]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (workspace.active === "thread") return false;
      workspace.select("thread");

      return true;
    });

    return () => subscription.remove();
  }, [workspace]);

  return workspace;
}

export function ThreadScreen({ id }: { id: string }) {
  const state = useThreadState(id);
  const interaction = useThreadReading(state);
  const { viewLoaded } = useDevicePreferences();
  const workspace = useThreadWorkspace(id, state.thread);
  const fileTab = workspace.currentFile;
  const activeTab = workspace.current;
  const composer = useThreadComposer(state);

  const [sheet, setSheet] = useState<"goal" | "side" | "files" | "preview" | null>(null);

  const { session, ready, snapshot, setDetails, projects, thread, turns, blocked } = state;
  const activeTurns = useMemo(() => turns.filter((turn) => !turn.rewindId), [turns]);

  if (!ready) return <ConversationSkeleton />;

  if (!session) return <Redirect href="/pair" />;

  return (
    <ThreadWorkspace key={id} workspace={workspace} snapshot={state.worktreeRemoved ? undefined : snapshot}>
      <ChatScreenFrame
        blurContent={false}
        header={
          <ThreadHeader
            stream={state.stream}
            syncStatus={state.syncStatus}
            history={state.history}
            snapshot={snapshot}
            thread={thread}
            project={projects.find((p) => p.id === thread?.projectId)}
            turns={activeTurns}
            onDetails={() => {
              setSheet(null);
              setDetails(true);
            }}
            onFiles={() => {
              setDetails(false);
              setSheet("files");
            }}
            onSideThread={() => setSheet("side")}
            onPreview={() => {
              setDetails(false);
              setSheet("preview");
            }}
            onGoal={
              thread && takesGoals(thread) && (!snapshot?.goal || isFinishedGoal(snapshot.goal.status))
                ? () => setSheet("goal")
                : undefined
            }
            goalOpen={Boolean(snapshot?.goal && !isFinishedGoal(snapshot.goal.status))}
            readOnly={state.home.away}
          />
        }
      >
        <ChatKeyboard composerHeight={composer.height}>
          <View
            onTouchStart={interaction?.touchStart}
            onTouchEnd={interaction?.touchEnd}
            onTouchCancel={interaction?.touchEnd}
            style={[
              { flex: 1 },
              activeTab ? { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0 } : undefined,
            ]}
            pointerEvents={activeTab ? "none" : "auto"}
            accessibilityElementsHidden={Boolean(activeTab)}
            importantForAccessibility={activeTab ? "no-hide-descendants" : "auto"}
          >
            <VisibilityScope visible={!activeTab}>
              <DropZone draft={state.dropDraft} disabled={blocked || state.requests.quoting}>
                <ChatBlurTarget>
                  {viewLoaded && <ThreadFinishTimeline state={state} composer={composer} />}
                </ChatBlurTarget>
                <ThreadComposerDock
                  id={id}
                  draft={state.draft}
                  visible={state.threadVisible}
                  state={state}
                  composer={composer}
                  bridge={state.composerBridge}
                  accessory={<ThreadStatus state={state} />}
                  tray={state.archived ? undefined : <ThreadTray state={state} />}
                />
              </DropZone>
            </VisibilityScope>
          </View>
          {fileTab && (
            <ChatBlurTarget>
              <WorkspaceFile
                key={`${id}:${fileTab.id}`}
                view={workspace}
                tab={fileTab}
                removed={state.worktreeRemoved}
              />
            </ChatBlurTarget>
          )}
          {activeTab?.kind === "module" && (
            <ChatBlurTarget>
              <WorkspaceModule key={`${id}:${activeTab.id}`} state={state} target={activeTab} />
            </ChatBlurTarget>
          )}
        </ChatKeyboard>
        {!activeTab && !sheet && <ThreadMiniPreview state={state} reserve={composer.reserve} />}
        <ThreadSheets state={state} sheet={sheet} onClose={() => setSheet(null)} />
        {!state.worktreeRemoved && <RewindSheet state={state.rewind} />}
      </ChatScreenFrame>
    </ThreadWorkspace>
  );
}

/** What floats above the tray: secrets, delivery issues and running background tasks. */
function ThreadStatus({ state }: { state: ThreadState }) {
  const { home, error } = state;
  const noticeHeight = useSharedValue(0);

  if (state.worktreeRemoved) return null;

  return (
    <View pointerEvents="box-none">
      <View
        pointerEvents="box-none"
        style={{ gap: 8 }}
        onLayout={(event) => noticeHeight.set(event.nativeEvent.layout.height)}
      >
        {!state.archived && <ThreadRequests state={state} />}
        {error ? <Notice error>{error}</Notice> : null}
        {state.thread?.preparationRequestId &&
          (state.thread.status === "creating" ? (
            <Notice>Preparing worktree…</Notice>
          ) : state.thread.status === "failed" ? (
            <Notice error>Worktree setup failed. Return to your draft to try again.</Notice>
          ) : null)}
        {state.replies.unconfirmed && (
          <Button title="Retry" variant="ghost" disabled={state.replies.retryDisabled} onPress={state.replies.retry} />
        )}
        {state.rewind.busy ? <Notice>Editing this thread…</Notice> : null}
        {state.rewind.error && !state.rewind.selected ? <Notice error>{state.rewind.error}</Notice> : null}
        {state.rewind.error && state.rewind.canRetry && !state.rewind.selected ? (
          <Button title="Retry" variant="ghost" onPress={state.rewind.retry} />
        ) : null}
        {state.rewind.saved ? (
          <Button title="Swap saved drafts" variant="ghost" disabled={state.blocked} onPress={state.rewind.swap} />
        ) : null}
        {home.away && (
          <Notice>
            {home.name} · {home.status}. Read only until it reconnects.
          </Notice>
        )}
      </View>
      <BackgroundTasksChip
        noticeHeight={noticeHeight}
        tasks={runningTasks(state.snapshot)}
        threadId={state.thread?.id ?? ""}
        disabled={home.away || state.stream.connection !== "live"}
      />
    </View>
  );
}
