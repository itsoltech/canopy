import { BotBrowserRequest } from "../preview/BotBrowserRequest";
import { ChatCard } from "./ChatCard";
import { VaultRequestCard } from "../vault/VaultRequest";
import { useCallback, useLayoutEffect, useMemo } from "react";
import { Platform, View } from "react-native";
import type { connectors } from "@canopy/contracts";
import { BotConnectorCard } from "./BotConnectorSetup";
import type { BotTimelineRow } from "@canopy/domain/bot-chat";
import { FeedAnchorCell, FeedAnchorProvider, useFeedAnchor } from "../../ui/feed-anchor";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { ArrivingCell } from "../../ui/MotionViews";
import { styles } from "../../ui/theme";
import { TimelineList } from "../composer/TimelineList";
import { BotStarterPrompts } from "./BotStarterPrompts";
import { BotStatusLine } from "./BotStatusLine";
import { ChatEventGroupHeader } from "./ChatEventGroupHeader";
import { ChatRowView } from "./ChatTimeline";
import type { BotConversationState } from "./BotChatScreen";

const chatRowId = (row: BotTimelineRow) => row.id;

// Inverted: keep the latest bubble above the expanded composer’s 32 dp fade.
const botChatContentStyle = [styles.page, { gap: 0, flexGrow: 1, paddingTop: 32 }];

interface FeedProps {
  state: BotConversationState;
  localBotId: string;
  onSetup: (account: connectors.ConnectorAccount) => void;
  onVault: (id: string) => void;
}

function useChatItem({ state, localBotId, onSetup, onVault }: FeedProps) {
  const { chat, live, setReaction, approvals, rows } = state;
  const { conversation } = chat;
  const { open, toggle, participants, answers, fileLabels, arrival } = rows;
  const { highlightedQuestionId } = state.findingNav;
  const canReply = !state.busy && state.draftLoaded && chat.online;
  const onReply = canReply ? state.reply : undefined;
  const firstRowId = rows.latestFirst.at(-1)?.id;

  return useCallback(
    ({ item }: { item: BotTimelineRow }) => (
      <ArrivingCell entering={arrival(item.id)}>
        {item.kind === "event-group" ? (
          <ChatEventGroupHeader count={item.events.length} open={open.has(item.id)} onToggle={() => toggle(item.id)} />
        ) : item.kind === "event" &&
          item.event.actorId === "activity" &&
          item.event.browserHandoffId &&
          item.event.browserThreadId ? (
          <View style={{ paddingTop: 12 }}>
            <ChatCard>
              <BotBrowserRequest
                key={item.event.browserHandoffId}
                handoffId={item.event.browserHandoffId}
                threadId={localBotId ? item.event.browserThreadId : ""}
                purpose={item.event.text}
                disabled={!live || !chat.online}
              />
            </ChatCard>
          </View>
        ) : item.kind === "event" && item.event.vaultRequestId && item.event.actorId === "activity" ? (
          <View style={{ paddingTop: 12 }}>
            <VaultRequestCard
              key={item.event.vaultRequestId}
              botId={localBotId}
              botName={conversation?.bot?.configuration?.name || "Bot"}
              requestId={item.event.vaultRequestId}
              disabled={!live || !chat.online}
              open={onVault}
            />
          </View>
        ) : item.kind === "event" && item.event.connectorSetupAccountId && item.event.actorId === "activity" ? (
          <View style={{ paddingTop: 12 }}>
            <BotConnectorCard
              botId={localBotId}
              accountId={item.event.connectorSetupAccountId}
              disabled={!live || !chat.online}
              onSetup={onSetup}
            />
          </View>
        ) : (
          <ChatRowView
            row={item}
            swipeMessages
            fileLabels={item.kind === "message" && item.message.attachments?.length ? fileLabels : undefined}
            linked={answers.questions.has(item.id)}
            answer={answers.replies.get(item.id)}
            highlighted={highlightedQuestionId === item.id}
            findings={state.findings}
            onJump={state.findingNav.open}
            participants={participants}
            firstRow={item.id === firstRowId}
            approvals={approvals}
            readOnly={!live}
            onAnswer={chat.answer}
            onSetReaction={setReaction}
            onReply={onReply}
          />
        )}
      </ArrivingCell>
    ),
    [
      arrival,
      open,
      toggle,
      participants,
      answers,
      fileLabels,
      highlightedQuestionId,
      state.findings,
      state.findingNav.open,
      firstRowId,
      approvals,
      live,
      chat.answer,
      chat.online,
      localBotId,
      onSetup,
      onVault,
      conversation?.bot?.configuration?.name,
      setReaction,
      onReply,
    ],
  );
}

export function BotChatFeed(props: FeedProps) {
  const { state } = props;
  const { chat, composer, rows } = state;
  const renderItem = useChatItem(props);
  const { following, history, conversation } = chat;
  const anchor = useFeedAnchor(following);
  const inset = Platform.OS === "ios" ? following.composerInset : undefined;
  const height = composer.reserve;

  // A resizable row in the inverted iOS feed also triggers native scroll anchoring.
  // Reserve the settled composer height in the same inset as the keyboard.
  useLayoutEffect(() => inset?.set(height), [inset, height]);

  const { composerState, composerBridge } = state;
  const empty = !!conversation && !conversation.historyHasMore && !rows.latestFirst.length;

  const offerPrompts =
    !!props.localBotId &&
    empty &&
    !conversation.working &&
    !conversation.messages.length &&
    state.live &&
    chat.online &&
    state.draftLoaded &&
    !state.busy;

  const listFooter = useMemo(() => {
    const footer = (
      <HistoryFooter hasMore={conversation?.historyHasMore} history={history} skeleton={!conversation} empty={empty} />
    );

    return offerPrompts ? (
      <BotStarterPrompts composerState={composerState} composerBridge={composerBridge} expand={composer.expand}>
        {footer}
      </BotStarterPrompts>
    ) : (
      footer
    );
  }, [conversation, history, empty, offerPrompts, composerState, composerBridge, composer.expand]);

  const listHeader = useMemo(
    () => (
      <>
        {state.activity && (
          <View style={{ paddingTop: 12 }}>
            <BotStatusLine {...state.activity} />
          </View>
        )}
        {!inset && <View style={{ height }} />}
      </>
    ),
    [state.activity, inset, height],
  );

  return (
    <FeedAnchorProvider value={anchor}>
      <TimelineList
        disclosureAddsRows
        CellRendererComponent={FeedAnchorCell}
        {...composer.listProps}
        onScroll={state.header.onScroll}
        composerInset={inset}
        onViewableItemsChanged={state.onViewableItemsChanged}
        onScrollToIndexFailed={state.findingNav.failed}
        style={styles.fill}
        data={rows.latestFirst}
        keyExtractor={chatRowId}
        contentContainerStyle={botChatContentStyle}
        keyboardShouldPersistTaps="handled"
        renderItem={renderItem}
        // Inverted: the footer is the top of the chat, the header sits under the latest message.
        ListFooterComponent={listFooter}
        ListHeaderComponent={listHeader}
      />
    </FeedAnchorProvider>
  );
}
