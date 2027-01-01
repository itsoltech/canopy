import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { formatAge } from "@canopy/domain/format";
import { plural } from "@canopy/domain/humanize";
import { useLayout } from "../../state/layout";
import { styles, font, useColors } from "../../ui/theme";
import { Icon } from "../../ui/Icon";
import { IconButton } from "../../ui/Button";
import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { MarkdownSnippet } from "../../ui/markdown/MarkdownSnippet";
import { MascotAvatar } from "../bots/BotAvatar";
import { useSidebarTypography } from "../navigation/sidebar-scale";

interface RoomListItemProps {
  room: ui.BotRoom;
  botsById: ReadonlyMap<string, bots.Bot>;
  active?: boolean;
  onActions?: ((id: string, anchor: PickerAnchor) => void) | undefined;
}

export const RoomListItem = memo(function RoomListItem({
  room,
  botsById,
  active = false,
  onActions,
}: RoomListItemProps) {
  const c = useColors("sidebar-list");
  const type = useSidebarTypography();
  const layout = useLayout();
  const rowAnchor = usePickerAnchor();
  const buttonAnchor = usePickerAnchor();
  const last = room.lastMessage;

  const author = last?.system
    ? "Canopy"
    : last?.authorBotId
      ? (room.members.find((m) => m.botId === last.authorBotId)?.name ?? "Bot")
      : "You";

  const createdAt = Date.parse(last?.createdAt ?? "");

  return (
    <View
      style={[styles.row, { paddingRight: 12, borderRadius: 12, backgroundColor: active ? c.inset : "transparent" }]}
    >
      <Pressable
        ref={rowAnchor}
        accessibilityRole="button"
        accessibilityLabel={`${room.name}, group, ${plural(room.members.length, "member")}`}
        accessibilityValue={last ? { text: `${author}: ${last.text || "Shared material"}` } : undefined}
        accessibilityState={{ selected: active }}
        onPress={() => layout.open({ pathname: "/bot-room/[id]", params: { id: room.id } })}
        onLongPress={onActions && (() => onActions(room.id, rowAnchor))}
        style={({ pressed }) => [
          styles.row,
          {
            flex: 1,
            minWidth: 0,
            gap: 12,
            minHeight: 48,
            paddingLeft: 12,
            paddingRight: onActions ? 12 : 0,
            paddingVertical: 8,
            borderRadius: 12,
            backgroundColor: pressed ? c.inset : "transparent",
          },
        ]}
      >
        <View
          style={{ width: 44, height: 44, flexShrink: 0 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {room.members.slice(0, 2).map((member, index) => {
            const bot = botsById.get(member.botId);
            const inset = index * 14;

            return (
              <View key={member.botId} style={{ position: "absolute", left: inset, top: inset }}>
                <MascotAvatar
                  id={member.botId}
                  size={30}
                  color={bot?.configuration?.color}
                  shape={bot?.configuration?.shape}
                  alive={false}
                />
              </View>
            );
          })}
          {room.members.length === 1 && (
            <View
              style={{
                position: "absolute",
                right: 0,
                bottom: 0,
                width: 30,
                height: 30,
                borderRadius: 15,
                backgroundColor: c.inset,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="user" size={18} color={c.muted} />
            </View>
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={[styles.row, { alignItems: "baseline" }]}>
            <Text
              numberOfLines={1}
              style={[type.title, { color: c.text, fontFamily: font.medium, flex: 1, minWidth: 0 }]}
            >
              {room.name}
            </Text>
            {Number.isFinite(createdAt) && (
              <Text numberOfLines={1} style={[type.caption, { color: c.muted, flexShrink: 0 }]}>
                {formatAge(timestampFromMs(createdAt))}
              </Text>
            )}
          </View>
          <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
            {last ? (
              <>
                {author}: <MarkdownSnippet text={last.text || "Shared material"} />
              </>
            ) : (
              plural(room.members.length, "member")
            )}
          </Text>
        </View>
      </Pressable>
      {onActions && (
        <IconButton
          ref={buttonAnchor}
          icon="ellipsis-horizontal"
          label={`Actions for ${room.name}`}
          onPress={() => onActions(room.id, buttonAnchor)}
        />
      )}
    </View>
  );
});
