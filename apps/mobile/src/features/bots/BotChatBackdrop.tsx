import { StyleSheet, View } from "react-native";
import { useColors } from "../../ui/theme";
import { hasAndroidChatBlur, headerFadeDistance } from "../navigation/ChatBlurTarget";

export function BotChatBackdrop({ sidebar = false }: { sidebar?: boolean }) {
  const colors = useColors();
  const background = sidebar ? colors.sidebar : colors.background;

  const gradient = hasAndroidChatBlur
    ? `${background}80, ${background}66 45%, ${background}00`
    : `${background}fa, ${background}dc 35%, ${background}8c 63%, ${background}26 85%, ${background}00`;

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          bottom: sidebar ? 0 : -headerFadeDistance,
          backgroundImage: `linear-gradient(to bottom, ${gradient})`,
        },
      ]}
    />
  );
}
