import { fuzzyRank } from "@canopy/domain/mentions";
import { memberLabel } from "@canopy/client-state/room-members";
import type { ui } from "@canopy/contracts";
import { Text, View, Pressable, ScrollView } from "react-native";
import { IconButton, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useKnownBots } from "../../state/bot-list";
import { MascotAvatar } from "../bots/BotAvatar";

export function RoomMentionPicker({
  members,
  query,
  onPick,
  onClose,
}: {
  members: ui.BotRoomMember[];
  query: string;
  onPick: (member: ui.BotRoomMember) => void;
  onClose: () => void;
}) {
  const c = useColors();
  const bots = useKnownBots();
  const matches = fuzzyRank(query, members, (m) => [m.name, m.botId]);

  return (
    <View style={{ borderRadius: 10, backgroundColor: c.inset, paddingHorizontal: 8 }}>
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[styles.caption, { color: c.muted, flex: 1 }]}>
          Group members
        </Text>
        <IconButton icon="x-mark" size="sm" label="Close suggestions" onPress={onClose} />
      </View>
      <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="always" style={{ maxHeight: 145 }}>
        {matches.map(({ item }) => {
          const config = bots.find((b) => b.id === item.botId)?.configuration;
          const label = memberLabel(item, members);

          return (
            <Pressable
              key={item.botId}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => onPick(item)}
              style={({ pressed }) => [
                styles.row,
                { minHeight: 44, gap: 8, padding: 4, backgroundColor: pressed ? c.pressed : "transparent" },
              ]}
            >
              <MascotAvatar
                id={item.botId}
                name={item.name}
                color={config?.color}
                shape={config?.shape}
                size={22}
                alive={false}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.body, { color: c.text }]}>{item.name}</Text>
                {label !== item.name && <Text style={[styles.caption, { color: c.muted }]}>{item.botId}</Text>}
              </View>
            </Pressable>
          );
        })}
        {!matches.length && <Notice>No matching group members.</Notice>}
      </ScrollView>
    </View>
  );
}
