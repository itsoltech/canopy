import { memo, useCallback, useMemo } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";
import { useGlobalSearchParams, usePathname } from "expo-router";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { bots, ui } from "@canopy/contracts";
import { compareConversations } from "@canopy/domain/bot-chat";
import { useViewportScroll } from "../../ui/useViewportScroll";
import { ViewportContext } from "../../ui/viewport";
import { useArrivals } from "../../ui/MotionViews";
import { ListSkeleton } from "../../ui/Skeleton";
import { Button, EmptyState, Notice } from "../../ui/components";
import { useAppearance } from "../../state/appearance";
import { useLayout } from "../../state/layout";
import { BotListItem } from "../bots/BotListItem";
import { useDevicePreferences } from "../settings/device-preferences";
import type { SidebarListHeader } from "./SidebarListHeader";
import { useRoomListMenu } from "../bot-rooms/RoomListActions";
import { RoomListItem } from "../bot-rooms/RoomListItem";
import { useRoomList } from "../bot-rooms/room-lists";

type Chat = { bot: bots.Bot; room?: never } | { room: ui.BotRoom; bot?: never };

type ChatEntry = Chat & { key: string };

const chatEntryKey = (row: ChatEntry) => row.key;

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

function useActiveChatKey(): string {
  const { wide } = useLayout();
  const pathname = usePathname();
  const { id } = useGlobalSearchParams<{ id?: string }>();

  if (!wide) return "";

  if (pathname.startsWith("/bot/") && id) return `bot:${id}`;

  if (pathname.startsWith("/bot-room/")) return `room:${pathname.slice("/bot-room/".length)}`;

  return "";
}

export const SidebarBotChats = memo(function SidebarBotChats({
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
  const activeKey = useActiveChatKey();
  const { view, setView } = useDevicePreferences();
  const result = useRoomList();
  const { viewport, scroll } = useViewportScroll(header.listProps.onScroll);
  const archivedOpen = view.archivedBotsExpanded;
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const archived = useMemo(
    () =>
      chatsFor(
        bots.filter((b) => b.archived),
        result.rooms?.filter((room) => room.archived) ?? [],
        query,
        [],
      ),
    [bots, result.rooms, query],
  );

  const shown = useMemo(
    () =>
      chatsFor(
        bots.filter((b) => !b.archived),
        result.rooms?.filter((room) => !room.archived) ?? [],
        query,
        pinned ?? [],
      ),
    [bots, result.rooms, query, pinned],
  );

  const shownKeys = useMemo(() => shown.map(chatEntryKey), [shown]);
  const arrive = useArrivals(shownKeys, botsLoaded && !result.pending);

  const onReloadRooms = useCallback(() => {
    void result.reload().catch(() => undefined);
  }, [result.reload]);

  const { open: openRoomMenu, menu: roomMenu } = useRoomListMenu(result, onReloadRooms);

  const renderChatRow = useCallback(
    (item: ChatEntry) =>
      item.bot ? (
        <BotListItem key={item.key} bot={item.bot} activityLive={botActivityLive} active={activeKey === item.key} />
      ) : (
        <RoomListItem
          key={item.key}
          room={item.room}
          botsById={byId}
          active={activeKey === item.key}
          onActions={item.room.archived ? undefined : openRoomMenu}
        />
      ),
    [botActivityLive, activeKey, byId, openRoomMenu],
  );

  const renderItem = useCallback(
    ({ item }: { item: ChatEntry }) => <Animated.View entering={arrive(item.key)}>{renderChatRow(item)}</Animated.View>,
    [arrive, renderChatRow],
  );

  const listEmpty = useMemo(
    () =>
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
      ) : undefined,
    [botsLoaded, botError, result.pending, result.error, archived.length, query],
  );

  const toggleArchived = useCallback(() => setView({ archivedBotsExpanded: !archivedOpen }), [setView, archivedOpen]);

  const listFooter = useMemo(
    () => (
      <BotChatsFooter
        botError={botError}
        roomError={result.error}
        onReloadRooms={onReloadRooms}
        archived={archived}
        archivedOpen={archivedOpen}
        onToggleArchived={toggleArchived}
        renderChatRow={renderChatRow}
      />
    ),
    [botError, result.error, onReloadRooms, archived, archivedOpen, toggleArchived, renderChatRow],
  );

  return (
    <ViewportContext.Provider value={viewport}>
      <Animated.FlatList
        data={shown}
        keyExtractor={chatEntryKey}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={7}
        updateCellsBatchingPeriod={32}
        {...header.listProps}
        onScroll={scroll}
        onContentSizeChange={viewport.refresh}
        renderItem={renderItem}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
      />
      {roomMenu}
    </ViewportContext.Provider>
  );
});

function BotChatsFooter({
  botError,
  roomError,
  onReloadRooms,
  archived,
  archivedOpen,
  onToggleArchived,
  renderChatRow,
}: {
  botError: string;
  roomError: string;
  onReloadRooms: () => void;
  archived: readonly ChatEntry[];
  archivedOpen: boolean;
  onToggleArchived: () => void;
  renderChatRow: (item: ChatEntry) => React.ReactNode;
}) {
  return (
    <View style={{ gap: 8 }}>
      {!!botError && <Notice error>{botError}</Notice>}
      {!!roomError && (
        <>
          <Notice error>Could not load groups. Check the connection and retry.</Notice>
          <Button size="sm" title="Retry loading groups" onPress={onReloadRooms} />
        </>
      )}
      {archived.length > 0 && (
        <>
          <Button
            variant="ghost"
            title={`${archivedOpen ? "Hide" : "Show"} archived chats · ${archived.length}`}
            onPress={onToggleArchived}
          />
          {archivedOpen && archived.map(renderChatRow)}
        </>
      )}
    </View>
  );
}
