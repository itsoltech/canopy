import { StyleSheet, View } from "react-native";
import { useColors } from "../../ui/theme";

/** Android keeps message shapes visible under the controls as the status-bar shade fades out. */
export function BotChatBackdrop() {
  const { background } = useColors();

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          bottom: -24,
          backgroundImage: `linear-gradient(to bottom, ${background}fa, ${background}dc 35%, ${background}8c 63%, ${background}26 85%, ${background}00)`,
        },
      ]}
    />
  );
}
