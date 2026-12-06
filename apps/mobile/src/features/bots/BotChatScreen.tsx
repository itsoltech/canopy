import { useFindingNavigation } from "../bot-rooms/useFindingNavigation";
import { useFinishFindings, useFinishAccess } from "../bot-rooms/finish-read";
import { useLayoutEffect, useMemo, useState } from "react";
import { Platform, View } from "react-native";
import { ArrivingCell, useArrivals } from "../../ui/MotionViews";
import { Redirect, router } from "expo-router";
import { TimelineList } from "../composer/TimelineList";
import { bots } from "@canopy/contracts";
import { botChatStep } from "@canopy/client-state/bot-chat-activity";
import { stateForStatus, type MascotState } from "@canopy/ui/mascot-expression";
import { splitId } from "@canopy/domain/computers";
import { useComputerHome } from "../computers/presence";
import { botParticipant, learnFromConversation, type ChatEntry, type BotTimelineRow } from "@canopy/domain/bot-chat";
import { useAppearance } from "../../state/appearance";
import { useOverviewStream } from "../../state/overview-bus";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { useBotSnapshot } from "../../state/bot";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { MessageSwipeScope } from "../../ui/MessageSwipe";
import { ConnectionBanner } from "../navigation/ConnectionStatus";
import { Notice } from "../../ui/components";
import { styles } from "../../ui/theme";
import { ChatKeyboard } from "../composer/ChatKeyboard";
import { ChatRowView, useChatRows } from "./ChatTimeline";
import { BotQuestionDraftProvider } from "./BotQuestionWizard";
import { OpenMessengerMessages } from "./MessengerMessage";
import { ChatEventGroupHeader } from "./ChatEventGroupHeader";
import { FeedAnchorCell, FeedAnchorProvider, useFeedAnchor } from "../../ui/feed-anchor";
import { BotStatusLine } from "./BotStatusLine";
import { BotDetailsPanel } from "./BotDetailsPanel";
import { BotChatHeader } from "./BotChatHeader";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { useFollowingList } from "../../ui/useFollowingList";
import { FloatingComposer } from "../composer/FloatingComposer";
import { useFloatingComposer } from "../composer/useFloatingComposer";
import { useBotMessage } from "./useBotMessage";
import { useBotHistoryViewport, useBotRead, useBotViewport } from "./useBotRead";
import { BotComposer } from "./BotComposer";
import { BotMentionSuggestions } from "./BotMentionSuggestions";
import { DropZone } from "../attachments/FileIntake";

const chatRowId = (row: BotTimelineRow) => row.id;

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
  const reading = connected && !chat.details && !rule;
  useBotRead(conversation, reading && following.atBottom, visible);
  const message = useBotMessage(id, live, following.resumeFollowing, bot?.configuration?.name);

  const approvals = useMemo(
    () =>
      conversation?.approvals.filter(
        (a) =>
          (threadsEnabled || !a.threadId) &&
          (a.allowedByRule || a.status === "pending" || (a.status === "expired" && seen.has(a.id))),
      ) ?? [],
    [conversation?.approvals, threadsEnabled, seen],
  );

  const rows = useChatRows(conversation, approvals, known);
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
  const mascotState = conversationMascotState(rows.last, id, message.busy, waiting, step?.state);

  const arrival = useArrivals(rows.latestFirst.map(chatRowId), Boolean(conversation), { newestFirst: true });

  const composer = useFloatingComposer(following, Boolean(message.draft.value.text.length || message.quotes.length));

  return {
    chat,
    home,
    bot,
    delegatedThreads,
    live,
    message,
    approvals,
    findings: findings.items,
    findingNav,
    activity:
      step && conversation?.bot
        ? { bot: botParticipant(conversation.bot), text: step.label, state: step.state, active: step.active }
        : undefined,
    mascotState,
    rows,
    arrival,
    composer,
    onViewableItemsChanged,
  };
}

function BotConversation({ id, rule }: { id: string; rule: string }) {
  const state = useBotConversation(id, rule);
  const [openMessages] = useState(() => new Set<string>());
  const { chat, home, bot, live, message, composer } = state;
  const { draft, busy, error, setError } = message;
  const { conversation, following, setDetails } = chat;

  if (!chat.session) return <Redirect href="/pair" />;

  return (
    <ChatScreenFrame
      header={
        <>
          <BotChatHeader
            bot={bot}
            state={state.mascotState}
            event={state.rows.messageEvent}
            alive={live && Boolean(conversation)}
            syncing={Boolean(conversation && !live)}
            onDetails={() => setDetails(true)}
          />
          <ConnectionBanner stream={home.away ? undefined : chat.stream} />
        </>
      }
    >
      <ChatKeyboard composerHeight={composer.height}>
        <DropZone draft={draft.files} disabled={!live || busy || !message.loaded}>
          <View style={styles.fill}>
            <OpenMessengerMessages.Provider value={openMessages}>
              <BotQuestionDraftProvider approvals={state.approvals}>
                <MessageSwipeScope>
                  <BotChatFeed state={state} />
                </MessageSwipeScope>
              </BotQuestionDraftProvider>
            </OpenMessengerMessages.Provider>
            <FloatingComposer
              overlay={
                <BotMentionSuggestions
                  id={id}
                  trigger={draft.trigger}
                  disabled={!live || busy}
                  onPick={(option) => draft.pickMention(option.mention)}
                />
              }
              motion={composer.motion}
              onLayout={composer.measure}
              onExpand={composer.expand}
              onLatest={following.atBottom ? undefined : composer.showLatest}
            >
              {!!state.findingNav.error && <Notice error>{state.findingNav.error}</Notice>}
              {error ? <Notice error>{error}</Notice> : null}
              {home.away && (
                <Notice>
                  {home.name} · {home.status}. Read only until it reconnects.
                </Notice>
              )}
              <BotComposer
                name={bot?.configuration?.name ?? ""}
                message={message}
                compact={composer.compact}
                onExpand={composer.expand}
                running={conversation?.working ?? false}
                stopping={chat.stopping}
                onStop={() => {
                  if (live)
                    void chat.stop().catch(() => setError("Could not stop the reply. Check the connection and retry."));
                }}
                disabled={!live || !chat.online || !conversation}
              />
            </FloatingComposer>
          </View>
        </DropZone>
      </ChatKeyboard>
      <BotDetailsPanel
        bot={bot}
        conversation={conversation}
        mascotState={state.mascotState}
        delegatedThreads={state.delegatedThreads}
        readOnly={!live}
        visible={chat.details || !!rule}
        selectedRule={rule}
        onLearn={
          live && chat.online && message.loaded && !busy
            ? () => {
                if (!draft.value.text.endsWith(learnFromConversation.prompt))
                  draft.appendText(learnFromConversation.prompt);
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

          if (index >= 0) following.list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
        }}
        onClose={() => {
          setDetails(false);

          if (rule) router.setParams({ rule: "" });
        }}
      />
    </ChatScreenFrame>
  );
}

function BotChatFeed({ state }: { state: ReturnType<typeof useBotConversation> }) {
  const { chat, live, message, approvals, rows, arrival, composer, onViewableItemsChanged } = state;
  const { following, history, conversation } = chat;
  const anchor = useFeedAnchor(following);
  const inset = Platform.OS === "ios" ? following.composerInset : undefined;
  const height = composer.height;

  // A resizable row in the inverted iOS feed also triggers native scroll anchoring.
  // Reserve the settled composer height in the same inset as the keyboard.
  useLayoutEffect(() => inset?.set(height), [inset, height]);

  return (
    <FeedAnchorProvider value={anchor}>
      <TimelineList
        disclosureAddsRows
        CellRendererComponent={FeedAnchorCell}
        {...composer.listProps}
        composerInset={inset}
        onViewableItemsChanged={onViewableItemsChanged}
        onScrollToIndexFailed={state.findingNav.failed}
        style={styles.fill}
        data={rows.latestFirst}
        keyExtractor={chatRowId}
        contentContainerStyle={[styles.page, { gap: 0, flexGrow: 1 }]}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ArrivingCell entering={arrival(item.id)}>
            {item.kind === "event-group" ? (
              <ChatEventGroupHeader
                count={item.events.length}
                open={rows.open.has(item.id)}
                onToggle={() => rows.toggle(item.id)}
              />
            ) : (
              <ChatRowView
                row={item}
                swipeMessages
                findings={state.findings}
                onJump={state.findingNav.open}
                participants={rows.participants}
                firstRow={item.id === rows.latestFirst.at(-1)?.id}
                approvals={approvals}
                readOnly={!live}
                onAnswer={chat.answer}
                onSetReaction={message.setReaction}
                onReply={
                  message.busy || !message.loaded || !chat.online
                    ? undefined
                    : (value) => {
                        composer.expand();
                        message.reply(value);
                      }
                }
              />
            )}
          </ArrivingCell>
        )}
        // Inverted: the footer is the top of the chat, the header sits under the latest message.
        ListFooterComponent={
          <HistoryFooter
            hasMore={conversation?.historyHasMore}
            history={history}
            skeleton={!conversation}
            empty={!!conversation && !conversation.historyHasMore && !rows.latestFirst.length}
          />
        }
        ListHeaderComponent={
          <>
            {state.activity && (
              <View style={{ paddingTop: 12 }}>
                <BotStatusLine {...state.activity} />
              </View>
            )}
            {!inset && <View style={{ height }} />}
          </>
        }
      />
    </FeedAnchorProvider>
  );
}
