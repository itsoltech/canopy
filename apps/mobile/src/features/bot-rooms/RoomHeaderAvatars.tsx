import { View } from "react-native";
import type { ui } from "@canopy/contracts";
import { useKnownBots } from "../../state/bot-list";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import { MascotAvatar } from "../bots/BotAvatar";

export function RoomHeaderAvatars({ room, size, online }: { room: ui.BotRoom; size: number; online: boolean }) {
  const known = useKnownBots();
  const c = useColors();
  const members = room.members.slice(0, 3);

  return (
    <View
      style={{ flexDirection: "row", alignItems: "center" }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {members.map((member, index) => {
        const bot = known.find((item) => item.id === member.botId);

        return (
          <View key={member.botId} style={{ marginStart: index ? -size / 4 : 0 }}>
            <MascotAvatar
              id={member.botId}
              size={size}
              shape={bot?.configuration?.shape}
              color={bot?.configuration?.color}
              alive={online && !room.archived && !bot?.archived}
            />
          </View>
        );
      })}
      {members.length === 0 && <Icon name="user-group" size={size} color={c.muted} />}
    </View>
  );
}
