import { Platform, StyleSheet, View } from "react-native";
import { useColors } from "../../ui/theme";
import { hasAndroidChatBlur, headerFadeDistance } from "../navigation/ChatBlurTarget";

export function BotChatBackdrop({
  sidebar = false,
  privateChat = false,
}: {
  sidebar?: boolean;
  privateChat?: boolean;
}) {
  const colors = useColors();
  const background = sidebar ? colors.sidebar : colors.background;

  const gradient =
    privateChat && Platform.OS === "android"
      ? `${background}fa, ${background}ef 49%, ${background}cc 65%, ${background}00`
      : hasAndroidChatBlur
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
