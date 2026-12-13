import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ReactNode } from "react";
import { Platform, View, type ViewProps } from "react-native";
import { useContentInsets } from "../../ui/ScreenFrame";
import { styles, useColors } from "../../ui/theme";

export const headerFadeDistance = 24;

export const hasAndroidChatBlur =
  Platform.OS === "android" && Platform.Version >= 31 && !!requireOptionalNativeModule("CanopyHeaderBlur");

const Target = hasAndroidChatBlur
  ? requireNativeView<ViewProps & { blurHeight: number }>("CanopyHeaderBlur", "ChatBlurTarget")
  : undefined;

export function ChatBlurTarget({ children, sidebar = false }: { children: ReactNode; sidebar?: boolean }) {
  const { top } = useContentInsets();
  const colors = useColors();

  if (!Target) return children;

  return (
    <Target style={styles.fill} blurHeight={sidebar ? top : top + headerFadeDistance}>
      {/* The blur needs an opaque canvas, including gaps between items. */}
      <View
        collapsable={false}
        style={[styles.fill, { backgroundColor: sidebar ? colors.sidebar : colors.background }]}
      >
        {children}
      </View>
    </Target>
  );
}
