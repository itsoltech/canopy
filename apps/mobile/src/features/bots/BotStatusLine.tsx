import { Text, View } from "react-native";
import type { ParticipantView } from "@canopy/domain/bot-chat";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { LiveText } from "../../ui/LiveText";
import { Swap } from "../../ui/MotionViews";
import { font, styles, useColors } from "../../ui/theme";
import { MascotAvatar } from "./BotAvatar";
import { botInk } from "./bot-ink";

/** The current activity beside the bot's avatar, with its name in group conversations. */
export function BotStatusLine({
  bot,
  text,
  state,
  named = false,
}: {
  bot: ParticipantView;
  text: string;
  state: MascotState;
  named?: boolean;
}) {
  const c = useColors();

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${bot.name}: ${text}`}
      accessibilityLiveRegion="polite"
      style={styles.row}
    >
      <MascotAvatar id={bot.id} name={bot.name} shape={bot.shape} color={bot.color} size={28} state={state} />
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 6 }}>
        {named && (
          <Text
            numberOfLines={1}
            style={[styles.body, { flexShrink: 1, fontFamily: font.medium, color: botInk(bot.color, c.dark, c.soft) }]}
          >
            {bot.name}
          </Text>
        )}
        <Swap value={text} style={{ maxWidth: "100%" }}>
          {state === "working" || state === "typing" ? (
            <LiveText style={styles.body}>{text}</LiveText>
          ) : (
            <Text style={[styles.body, { color: c.muted }]}>{text}</Text>
          )}
        </Swap>
      </View>
    </View>
  );
}
