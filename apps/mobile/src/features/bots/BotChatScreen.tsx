import { BrowserRequestHost } from "../preview/BrowserRequest";
import { BotChatPreview } from "../preview/BotChatPreview";
import { VaultRequestSheet } from "../vault/VaultRequest";
import { useFindingNavigation } from "../bot-rooms/useFindingNavigation";
import { useFinishFindings, useFinishAccess } from "../bot-rooms/finish-read";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { Redirect, router } from "expo-router";
import { bots, type connectors, type ui } from "@canopy/contracts";
import { botChatStep } from "@canopy/client-state/bot-chat-activity";
import { stateForStatus, type MascotState } from "@canopy/ui/mascot-expression";
import { splitId } from "@canopy/domain/computers";
import { useComputerHome } from "../computers/presence";
import {
  botParticipant,
  learnFromConversation,
  type ChatEntry,
  type ChatMessageView,
  type BotTimelineRow,
} from "@canopy/domain/bot-chat";
import { useAppearance } from "../../state/appearance";
import { useOverviewStream } from "../../state/overview-bus";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { useBotSnapshot } from "../../state/bot";
import { MessageSwipeScope } from "../../ui/MessageSwipe";
import { ConnectionBanner } from "../navigation/ConnectionStatus";
import { styles } from "../../ui/theme";
import { ChatKeyboard } from "../composer/ChatKeyboard";
import { useChatRows } from "./useChatRows";
import { BotQuestionDraftProvider } from "./BotQuestionWizard";
import { OpenMessengerMessages } from "./MessengerMessage";
import { BotDetailsPanel } from "./BotDetailsPanel";
import { BotChatHeader, useBotHeaderScroll } from "./BotChatHeader";
import { ChatBlurTarget } from "../navigation/ChatBlurTarget";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { useFollowingList } from "../../ui/useFollowingList";
import { useFloatingComposer } from "../composer/useFloatingComposer";
import { useBotHistoryViewport, useBotRead, useBotViewport } from "./useBotRead";
import { DropZone } from "../attachments/FileIntake";
import { botComposerState } from "./composer-state";
import { BotComposerDock, type BotComposerBridge } from "./BotComposerDock";
import { BotConnectorSheet } from "./BotConnectorSetup";
import { BotChatFeed } from "./BotChatFeed";
import { RoutineAction } from "./ChatMessageActions";
import { RoutineRequestSheet } from "./RoutineRequestSheet";

export type BotConversationState = ReturnType<typeof useBotConversation>;

function useBotChat(id: string) {
  const { session, client, online } = useSession();
  const history = useBotSnapshot(id);
  const { snapshot: conversation, stream } = history;
  const [details, setDetails] = useState(false);
  const [stopping, setStopping] = useState(false);
  const following = useFollowingList<BotTimelineRow>(true);

  const stop = async () => {
    if (stopping || !client) return;
    setStopping(true);

    try {
      await client.api.interruptBot({ botId: id });
    } finally {
      setStopping(false);
    }
  };

  // Your other bots name the counterparts of bot ⇄ bot exchanges: the shared list keeps them current.
  const botList = useBotList();
  const known = useKnownBots(botList.data?.bots);

  return {
    session,
    client,
    online,
    conversation,
    details,
    setDetails,
    stopping,
    stop,
    following,
    stream,
    seen: history.seen,
    history: history.history,
    known,
    botListCurrent: botList.loaded && !botList.stale && !botList.error,
    answer: history.answer,
  };
}

export function BotChatScreen({ id, rule = "" }: { id: string; rule?: string }) {
  const { session } = useSession();

  return <BotConversation key={JSON.stringify([session?.fingerprint, session?.deviceId, id])} id={id} rule={rule} />;
}

function conversationMascotState(
  last: ChatEntry | undefined,
  id: string,
  sending: boolean,
  waiting: boolean,
  activityState: MascotState | undefined,
): MascotState {
  if (waiting) return "waiting";

  if (activityState) return activityState;

  if (last?.kind === "error") return "error";

  if (sending) return "working";

  return last?.kind === "message" && last.message.senderId === id ? "done" : "idle";
}

function currentActivity(conversation: bots.BotConversation | undefined, waiting: boolean) {
  if (!conversation) return;

  const activity = conversation.chatActivity;

  if (activity != null && activity !== bots.BotChatActivity.UNSPECIFIED) return botChatStep(activity);

  // Older gateways only send the working flag and a status line.
  if (!conversation.working && !conversation.statusLine) return;
  const label = conversation.statusLine || (waiting ? "Waiting for you" : "Typing…");
  const state = waiting ? "waiting" : stateForStatus(label);

  return { label, state, active: state === "working" || state === "typing" };
}

function useChatActivity(bot: bots.Bot | undefined, step: ReturnType<typeof currentActivity>) {
  const { label, state, active } = step ?? {};

  return useMemo(
    () => (bot && label && state ? { bot: botParticipant(bot), text: label, state, active: !!active } : undefined),
    [bot, label, state, active],
  );
}

function useBotConversation(id: string, rule: string) {
  const chat = useBotChat(id);
  const { threadsEnabled } = useAppearance();
  const { conversation, known, stream, following, seen } = chat;
  const overviewStream = useOverviewStream();

  const home = useComputerHome(conversation?.bot?.nodeId || splitId(id).node);
  const summary = known.find((bot) => bot.id === id);
  const bot = conversation?.bot ?? summary;

  const delegatedThreads =
    chat.botListCurrent && !home.away && overviewStream.connection === "live" ? summary?.delegatedThreads : undefined;

  const connected = stream.connection === "live" && !home.away;
  const live = connected && !bot?.archived;
  const { visible, onViewableItemsChanged } = useBotViewport();
  const [routine, setRoutine] = useState<ui.Quote | "new">();
  const routineAction = useMemo(() => ({ botId: id, open: setRoutine }), [id]);
  const reading = connected && !chat.details && !rule && !routine;
  useBotRead(conversation, reading && following.atBottom, visible);

  const composerState = useMemo(() => botComposerState(chat.client, id), [chat.client, id]);
  const screenDraftKey = useSyncExternalStore(composerState.subscribe, composerState.screenStateKey);
  const [sendingFlag, loadedFlag, hasDraftFlag] = screenDraftKey.split(":");
  const busy = sendingFlag === "1";
  const draftLoaded = loadedFlag === "1";
  const hasDraft = hasDraftFlag === "1";
  const composerBridge = useRef<BotComposerBridge | null>(null);

  const approvals = useMemo(
    () =>
      conversation?.approvals.filter(
        (a) =>
          (threadsEnabled || !a.threadId) &&
          (a.allowedByRule ||
            (a.kind === "question" && a.status === "approved" && !!a.answer && !a.threadId) ||
            a.status === "pending" ||
            (a.status === "expired" && seen.has(a.id))),
      ) ?? [],
    [conversation?.approvals, threadsEnabled, seen],
  );

  const rows = useChatRows(conversation, approvals, known, composerState);
  const finishAccess = useFinishAccess();

  const findings = useFinishFindings(
    "bot",
    id,
    finishAccess.findings && reading && live && !!bot && !bot.nodeId && !splitId(id).node,
  );

  const findingNav = useFindingNavigation(
    rows.latestFirst,
    conversation,
    following,
    chat.history,
    home.away || bot?.archived ? "unavailable" : stream.connection,
    visible,
  );

  useBotHistoryViewport(rows.latestFirst, visible, conversation, reading, chat.history);
  const waiting = approvals.some((a) => a.status === "pending");

  const step = live ? currentActivity(conversation, waiting) : undefined;
  const mascotState = conversationMascotState(rows.last, id, busy, waiting, step?.state);

  const composer = useFloatingComposer(following, hasDraft);
  const header = useBotHeaderScroll(composer.listProps.onScroll, following.distance);
  const { expand } = composer;

  const setReaction = useMemo(
    () =>
      chat.client && chat.online && live
        ? async (messageId: string, emoji: string, active: boolean) => {
            await chat.client!.api.setBotMessageReaction(
              { botId: id, messageId, emoji, active },
              { timeoutMs: 20_000 },
            );
          }
        : undefined,
    [chat.client, chat.online, live, id],
  );

  const reply = useCallback(
    (value: ChatMessageView) => {
      expand();
      composerBridge.current?.reply(value);
    },
    [expand],
  );

  const dropDraft = useMemo(
    () => ({
      get maxFileBytes() {
        return composerBridge.current?.maxFileBytes ?? 0;
      },
      addIntake(files: Parameters<BotComposerBridge["addIntake"]>[0]) {
        composerBridge.current?.addIntake(files);
      },
    }),
    [],
  );

  const activity = useChatActivity(conversation?.bot, step);

  return {
    chat,
    home,
    bot,
    delegatedThreads,
    live,
    composerState,
    routine,
    routineAction,
    setRoutine,
    composerBridge,
    dropDraft,
    busy,
    draftLoaded,
    setReaction,
    reply,
    approvals,
    findings: findings.items,
    findingNav,
    activity,
    mascotState,
    header,
    rows,
    composer,
    onViewableItemsChanged,
  };
}

function BotConversation({ id, rule }: { id: string; rule: string }) {
  const state = useBotConversation(id, rule);
  const [requestId, setRequestId] = useState("");
  const [setupAccount, setSetupAccount] = useState<connectors.ConnectorAccount>();
  const [openMessages] = useState(() => new Set<string>());
  const { chat, home, bot, live, busy, draftLoaded, composer } = state;
  const { conversation, following, setDetails } = chat;
  const localBotId = conversation?.bot?.id === id && !conversation.bot.nodeId && !splitId(id).node ? id : "";
  const detailsVisible = chat.details || !!rule;
  const [detailsOpened, setDetailsOpened] = useState(detailsVisible);

  if (detailsVisible && !detailsOpened) setDetailsOpened(true);

  if (!chat.session) return <Redirect href="/pair" />;

  const content = (
    <ChatScreenFrame
      blurContent={false}
      privateChat
      header={
        <>
          <BotChatHeader
            bot={bot}
            state={state.mascotState}
            progress={state.header.progress}
            event={state.rows.messageEvent}
            alive={live && Boolean(conversation)}
            onDetails={() => setDetails(true)}
          />
          <ConnectionBanner stream={home.away ? undefined : chat.stream} showSyncing={Boolean(conversation)} />
        </>
      }
    >
      <ChatKeyboard composerHeight={composer.height}>
        <DropZone draft={state.dropDraft} disabled={!live || busy || !draftLoaded}>
          <View style={styles.fill}>
            <ChatBlurTarget>
              <OpenMessengerMessages.Provider value={openMessages}>
                <BotQuestionDraftProvider approvals={state.approvals}>
                  <MessageSwipeScope>
                    <RoutineAction value={live && chat.online && !busy ? state.routineAction : undefined}>
                      <BotChatFeed
                        state={state}
                        localBotId={localBotId}
                        onSetup={setSetupAccount}
                        onVault={setRequestId}
                      />
                    </RoutineAction>
                  </MessageSwipeScope>
                </BotQuestionDraftProvider>
              </OpenMessengerMessages.Provider>
            </ChatBlurTarget>
            <BotComposerDock
              id={id}
              composerState={state.composerState}
              bot={bot}
              live={live}
              online={chat.online}
              lastSentSeq={conversation?.messages.findLast((message) => message.senderId === "user")?.seq ?? 0n}
              hasConversation={Boolean(conversation)}
              running={conversation?.working ?? false}
              stopping={chat.stopping}
              onStop={chat.stop}
              onSend={following.resumeFollowing}
              composer={composer}
              atBottom={following.atBottom}
              findingError={state.findingNav.error}
              homeAway={home.away}
              homeName={home.name}
              homeStatus={home.status}
              bridge={state.composerBridge}
            />
          </View>
        </DropZone>
      </ChatKeyboard>
      {live && !detailsVisible && conversation?.bot?.id === id && conversation.previewTurns.length > 0 && (
        <BotChatPreview turns={conversation.previewTurns} reserve={composer.reserve} />
      )}
      {!!requestId && !!localBotId && (
        <VaultRequestSheet
          key={requestId}
          botId={localBotId}
          botName={bot?.configuration?.name || "Bot"}
          requestId={requestId}
          disabled={!live || !chat.online}
          onClose={() => setRequestId("")}
        />
      )}
      {setupAccount && localBotId && (
        <BotConnectorSheet
          botId={localBotId}
          account={setupAccount}
          disabled={!live || !chat.online}
          onClose={() => setSetupAccount(undefined)}
        />
      )}
      {state.routine && (
        <RoutineRequestSheet
          source={state.routine === "new" ? undefined : state.routine}
          conversation={conversation}
          disabled={!live || busy}
          onClose={() => state.setRoutine(undefined)}
          onSent={() => {
            setDetails(false);
            following.resumeFollowing();
          }}
        />
      )}
      {detailsOpened && (
        <ConversationDetails state={state} localBotId={localBotId} rule={rule} visible={detailsVisible} />
      )}
    </ChatScreenFrame>
  );

  return <BrowserRequestHost>{content}</BrowserRequestHost>;
}

function ConversationDetails({
  state,
  localBotId,
  rule,
  visible: detailsVisible,
}: {
  state: BotConversationState;
  localBotId: string;
  rule: string;
  visible: boolean;
}) {
  const { chat, bot, live, draftLoaded, busy, composer } = state;
  const { conversation, following, setDetails } = chat;

  return (
    <BotDetailsPanel
      localBotId={localBotId}
      bot={bot}
      conversation={conversation}
      mascotState={state.mascotState}
      delegatedThreads={state.delegatedThreads}
      readOnly={!live}
      visible={detailsVisible && !state.routine}
      approvals={state.approvals}
      activity={state.activity?.text}
      onCreate={live && chat.online && !busy ? () => state.setRoutine("new") : undefined}
      selectedRule={rule}
      onLearn={
        live && chat.online && draftLoaded && !busy
          ? () => {
              state.composerBridge.current?.appendLearnPrompt(learnFromConversation.prompt);
              setDetails(false);
              composer.expand();
            }
          : undefined
      }
      onFinding={(entryId) => {
        setDetails(false);
        state.findingNav.open(entryId);
      }}
      onReveal={(approvalId) => {
        setDetails(false);
        const index = state.rows.latestFirst.findIndex((row) => row.id === approvalId);

        if (index >= 0) {
          following.reader.seek(true);
          following.list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
        }
      }}
      onClose={() => {
        setDetails(false);

        if (rule) router.setParams({ rule: "" });
      }}
    />
  );
}
