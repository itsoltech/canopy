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

export function ChatBlurTarget({ children }: { children: ReactNode }) {
  const { top } = useContentInsets();
  const { background } = useColors();

  if (!Target) return children;

  return (
    <Target style={styles.fill} blurHeight={top + headerFadeDistance}>
      {/* One opaque child supplies message and canvas colors to the blur, including the gaps between bubbles. */}
      <View collapsable={false} style={[styles.fill, { backgroundColor: background }]}>
        {children}
      </View>
    </Target>
  );
}
