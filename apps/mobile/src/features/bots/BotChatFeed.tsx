import { useCallback, useLayoutEffect, useMemo } from "react";
import { Platform, View } from "react-native";
import type { BotTimelineRow } from "@canopy/domain/bot-chat";
import { FeedAnchorCell, FeedAnchorProvider, useFeedAnchor } from "../../ui/feed-anchor";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { ArrivingCell } from "../../ui/MotionViews";
import { styles } from "../../ui/theme";
import { TimelineList } from "../composer/TimelineList";
import { BotStatusLine } from "./BotStatusLine";
import { ChatEventGroupHeader } from "./ChatEventGroupHeader";
import { ChatRowView } from "./ChatTimeline";
import type { BotConversationState } from "./BotChatScreen";

const chatRowId = (row: BotTimelineRow) => row.id;
const botChatContentStyle = [styles.page, { gap: 0, flexGrow: 1 }];

export function BotChatFeed({ state }: { state: BotConversationState }) {
  const {
    chat,
    live,
    busy,
    draftLoaded,
    setReaction,
    reply,
    approvals,
    rows,
    arrival,
    composer,
    onViewableItemsChanged,
  } = state;

  const { following, history, conversation } = chat;
  const anchor = useFeedAnchor(following);
  const inset = Platform.OS === "ios" ? following.composerInset : undefined;
  const height = composer.height;
  const canReply = !busy && draftLoaded && chat.online;
  const onReply = canReply ? reply : undefined;
  const firstRowId = rows.latestFirst.at(-1)?.id;

  // A resizable row in the inverted iOS feed also triggers native scroll anchoring.
  // Reserve the settled composer height in the same inset as the keyboard.
  useLayoutEffect(() => inset?.set(height), [inset, height]);

  const renderItem = useCallback(
    ({ item }: { item: BotTimelineRow }) => (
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
      rows.open,
      rows.toggle,
      rows.participants,
      state.findings,
      state.findingNav.open,
      firstRowId,
      approvals,
      live,
      chat.answer,
      setReaction,
      onReply,
    ],
  );

  const listFooter = useMemo(
    () => (
      <HistoryFooter
        hasMore={conversation?.historyHasMore}
        history={history}
        skeleton={!conversation}
        empty={!!conversation && !conversation.historyHasMore && !rows.latestFirst.length}
      />
    ),
    [conversation, history, rows.latestFirst.length],
  );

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
        composerInset={inset}
        onViewableItemsChanged={onViewableItemsChanged}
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
