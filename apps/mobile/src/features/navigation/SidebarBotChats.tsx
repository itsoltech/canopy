import { useMemo } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { bots, ui } from "@canopy/contracts";
import { compareConversations } from "@canopy/domain/bot-chat";
import { useViewportScroll } from "../../ui/useViewportScroll";
import { ViewportContext } from "../../ui/viewport";
import { useMotion } from "../../ui/motion";
import { useArrivals } from "../../ui/MotionViews";
import { ListSkeleton } from "../../ui/Skeleton";
import { Button, EmptyState, Notice } from "../../ui/components";
import { useAppearance } from "../../state/appearance";
import { BotListItem } from "../bots/BotListItem";
import { useDevicePreferences } from "../settings/device-preferences";
import type { SidebarListHeader } from "./SidebarListHeader";
import { RoomListItem } from "../bot-rooms/RoomListItem";
import { useRoomList } from "../bot-rooms/room-lists";

type Chat = { bot: bots.Bot; room?: never } | { room: ui.BotRoom; bot?: never };

function chatsFor(bots: readonly bots.Bot[], rooms: readonly ui.BotRoom[], query: string, pinned: readonly string[]) {
  const rows: (Chat & { key: string; name: string; activeAt: number; pinIndex: number })[] = [];

  for (const bot of bots) {
    const name = bot.configuration?.name ?? "";

    if (!`${name} ${bot.lastMessage?.text ?? ""}`.toLowerCase().includes(query)) continue;
    const at = bot.lastMessage?.createdAt ?? bot.createdAt;
    rows.push({
      bot,
      key: `bot:${bot.id}`,
      name,
      activeAt: at ? timestampMs(at) : 0,
      pinIndex: pinned.indexOf(bot.id),
    });
  }

  for (const room of rooms) {
    const preview = room.lastMessage ? room.lastMessage.text || "Shared material" : "";

    if (!`${room.name} ${room.members.map((m) => m.name).join(" ")} ${preview}`.toLowerCase().includes(query)) continue;
    rows.push({
      room,
      key: `room:${room.id}`,
      name: room.name,
      activeAt: Date.parse(room.lastMessage?.createdAt ?? "") || 0,
      pinIndex: -1,
    });
  }

  return rows.sort(compareConversations);
}

export function SidebarBotChats({
  header,
  query,
  bots,
  botError,
  botsLoaded,
  botActivityLive,
}: {
  header: SidebarListHeader;
  query: string;
  bots: readonly bots.Bot[];
  botError: string;
  botsLoaded: boolean;
  botActivityLive: boolean;
}) {
  const pinned = useAppearance().user?.sidebar?.pinnedBotIds;
  const { layout } = useMotion();
  const device = useDevicePreferences();
  const result = useRoomList();
  const { viewport, scroll } = useViewportScroll(header.listProps.onScroll);
  const archivedOpen = device.view.archivedBotsExpanded;
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const archived = useMemo(
    () =>
      chatsFor(
        bots.filter((b) => b.archived),
        [],
        query,
        [],
      ).flatMap((chat) => (chat.bot ? [chat.bot] : [])),
    [bots, query],
  );

  const shown = useMemo(
    () =>
      chatsFor(
        bots.filter((b) => !b.archived),
        result.rooms ?? [],
        query,
        pinned ?? [],
      ),
    [bots, result.rooms, query, pinned],
  );

  const arrive = useArrivals(
    shown.map((row) => row.key),
    botsLoaded && !result.pending,
  );

  return (
    <ViewportContext.Provider value={viewport}>
      <Animated.FlatList
        data={shown}
        keyExtractor={(row) => row.key}
        itemLayoutAnimation={layout}
        {...header.listProps}
        onScroll={scroll}
        onContentSizeChange={viewport.refresh}
        renderItem={({ item }) => (
          <Animated.View entering={arrive(item.key)}>
            {item.bot ? (
              <BotListItem bot={item.bot} activityLive={botActivityLive} />
            ) : (
              <RoomListItem room={item.room} botsById={byId} />
            )}
          </Animated.View>
        )}
        ListEmptyComponent={
          (!botsLoaded && !botError) || result.pending ? (
            <ListSkeleton avatar />
          ) : !botError && !result.error && !archived.length ? (
            <View style={{ padding: 8 }}>
              <EmptyState
                icon="chat-bubble-left-right"
                title={query ? "No matching chats" : "No chats yet"}
                description={query ? "Try another name or message." : "Create a bot to start a conversation."}
              />
            </View>
          ) : undefined
        }
        ListFooterComponent={
          <View style={{ gap: 8 }}>
            {!!botError && <Notice error>{botError}</Notice>}
            {!!result.error && (
              <>
                <Notice error>Could not load rooms. Check the connection and retry.</Notice>
                <Button
                  size="sm"
                  title="Retry loading rooms"
                  onPress={() => void result.reload().catch(() => undefined)}
                />
              </>
            )}
            {archived.length > 0 && (
              <>
                <Button
                  variant="ghost"
                  title={`${archivedOpen ? "Hide" : "Show"} archived bots · ${archived.length}`}
                  onPress={() => device.setView({ archivedBotsExpanded: !archivedOpen })}
                />
                {archivedOpen &&
                  archived.map((bot) => <BotListItem key={bot.id} bot={bot} activityLive={botActivityLive} />)}
              </>
            )}
          </View>
        }
      />
    </ViewportContext.Provider>
  );
}
