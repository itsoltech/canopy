import { useCallback, useMemo } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";
import { Redirect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  botParticipant,
  exchangeEntries,
  layoutChat,
  type ChatRow,
  type ParticipantView,
} from "@canopy/domain/bot-chat";
import { useKnownBots } from "../../state/bot-list";
import { useSession } from "../../state/session";
import { useBotExchange } from "../../state/bot-exchange";
import { ConversationSkeleton, Skeleton } from "../../ui/Skeleton";
import { ScreenHeader } from "../../ui/components";
import { ConnectionBanner } from "../navigation/ConnectionStatus";
import { styles } from "../../ui/theme";
import { useFollowingList } from "../../ui/useFollowingList";
import { ChatRowView } from "./ChatTimeline";
import { BotAvatar } from "./BotAvatar";
import { HistoryFooter } from "../../ui/HistoryFooter";

const emptyApprovals: never[] = [];
const exchangeRowKey = (row: ChatRow) => row.id;

/** The same history behind “Message from” and grouped exchanges, with a persistent read-only snapshot. */
export function BotExchangeScreen({ id, botId }: { id: string; botId?: string }) {
  const { session } = useSession();
  const bots = useKnownBots();
  const { snapshot, stream, history } = useBotExchange(id);
  const following = useFollowingList<ChatRow>();

  const participants = useMemo(
    () => [...new Map([...bots, ...(snapshot?.participants ?? [])].map((bot) => [bot.id, bot])).values()],
    [bots, snapshot?.participants],
  );

  const bot =
    participants.find((bot) => bot.id === botId) ??
    participants.find((bot) => snapshot?.messages.some((m) => m.botId === bot.id));

  const last = snapshot?.messages.at(-1);
  const replied = !!last && last.senderId === bot?.id;

  const { directory, latestFirst } = useMemo(() => {
    const directory = new Map<string, ParticipantView>(participants.map((bot) => [bot.id, botParticipant(bot)]));
    const messages = snapshot?.messages ?? [];

    for (const { senderId: id } of messages) {
      if (!directory.has(id) && !["user", "system", "self"].includes(id))
        directory.set(id, { id, kind: "bot", name: "Deleted bot", shape: "round", color: "#71717a" });
    }

    const latestFirst = layoutChat({
      entries: exchangeEntries(messages),
      participants: directory,
      me: "me",
      kind: "watch",
    }).reverse();

    return { directory, latestFirst };
  }, [snapshot, participants]);

  const renderItem = useCallback(
    ({ item, index }: { item: ChatRow; index: number }) => (
      <ChatRowView
        row={item}
        approvals={emptyApprovals}
        participants={directory}
        firstRow={index === latestFirst.length - 1}
        gutter
        readOnly
      />
    ),
    [directory, latestFirst.length],
  );

  if (!session) return <Redirect href="/pair" />;

  return (
    <SafeAreaView style={styles.fill} edges={["top", "left", "right"]}>
      <ScreenHeader
        title={bot?.configuration?.name ?? ""}
        loading={!bot}
        subtitle={stream.connection === "live" ? "Bot conversation" : "Syncing…"}
        right={
          bot ? (
            <BotAvatar
              bot={bot}
              size={32}
              state={replied ? "done" : "idle"}
              event={last?.id}
              alive={!!snapshot && stream.connection === "live"}
            />
          ) : (
            <Skeleton style={{ width: 32, height: 32, borderRadius: 16 }} />
          )
        }
      />
      <ConnectionBanner stream={stream} />
      <Animated.FlatList
        {...following.listProps}
        onEndReached={() => {
          if (!following.isFollowing()) void history.load();
        }}
        onEndReachedThreshold={0.3}
        data={latestFirst}
        keyExtractor={exchangeRowKey}
        initialNumToRender={10}
        maxToRenderPerBatch={6}
        windowSize={7}
        updateCellsBatchingPeriod={32}
        contentContainerStyle={[styles.page, { gap: 0, flexGrow: 1 }]}
        renderItem={renderItem}
        ListFooterComponent={
          <View style={{ gap: 12 }}>
            <HistoryFooter hasMore={snapshot?.historyHasMore} history={history} />
            {!snapshot && <ConversationSkeleton />}
          </View>
        }
      />
    </SafeAreaView>
  );
}
