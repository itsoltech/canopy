import { requireNativeView } from "expo";
import { StyleSheet, type ViewProps } from "react-native";
import { useAppearance } from "../../state/appearance";
import { headerFadeDistance } from "../navigation/ChatBlurTarget";

const HeaderBlur = requireNativeView<ViewProps & { dark: boolean; fadeDistance: number }>(
  "CanopyHeaderBlur",
  "CanopyHeaderBlurView",
);

export function BotChatBackdrop() {
  const { dark } = useAppearance();

  return <HeaderBlur dark={dark} fadeDistance={headerFadeDistance} pointerEvents="none" style={layout.backdrop} />;
}

const layout = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, bottom: -headerFadeDistance },
});
