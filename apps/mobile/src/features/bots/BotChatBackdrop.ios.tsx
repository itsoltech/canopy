import { requireNativeView } from "expo";
import { StyleSheet, type ViewProps } from "react-native";
import { useAppearance } from "../../state/appearance";
import { headerFadeDistance } from "../navigation/ChatBlurTarget";

const HeaderBlur = requireNativeView<ViewProps & { dark: boolean }>("CanopyHeaderBlur", "CanopyHeaderBlurView");

export function BotChatBackdrop({ sidebar = false }: { sidebar?: boolean }) {
  const { dark } = useAppearance();

  return <HeaderBlur dark={dark} pointerEvents="none" style={sidebar ? StyleSheet.absoluteFill : layout.backdrop} />;
}

const layout = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, bottom: -headerFadeDistance },
});
