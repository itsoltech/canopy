import type { ReactNode } from "react";
import { router } from "expo-router";
import { Platform, StyleSheet, View } from "react-native";
import { useLayout } from "../../state/layout";
import { IconButton } from "../../ui/Button";
import { useColors } from "../../ui/theme";
import { SidebarToggle } from "./SidebarToggle";

export const inlineChatIdentity = Platform.OS === "android";

export function useChatHeaderGlass() {
  const c = useColors();

  return { borderWidth: StyleSheet.hairlineWidth, backgroundColor: `${c.surface}dc`, borderColor: c.ring };
}

export function ChatHeaderFrame({
  children,
  trailing,
  backLabel = "Back",
  onWidth,
}: {
  children: ReactNode;
  trailing?: ReactNode;
  backLabel?: string;
  onWidth?: (width: number) => void;
}) {
  const { wide } = useLayout();
  const glass = useChatHeaderGlass();

  return (
    <View
      pointerEvents="box-none"
      style={s.header}
      onLayout={onWidth && ((event) => onWidth(event.nativeEvent.layout.width))}
    >
      <View style={[s.side, glass]}>
        {wide ? (
          <SidebarToggle round />
        ) : (
          <IconButton
            icon="chevron-left"
            label={backLabel}
            iconSize={20}
            round
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          />
        )}
      </View>
      <View pointerEvents="box-none" style={[s.center, inlineChatIdentity && s.leading]}>
        {children}
      </View>
      {(trailing || !inlineChatIdentity) && (
        <View pointerEvents="box-none" style={[s.side, Boolean(trailing) && glass]}>
          {trailing}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
  },
  side: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  center: { flex: 1, minWidth: 0, alignItems: "center", gap: 2 },
  leading: { alignItems: "flex-start" },
});
