import type { IconName } from "@canopy/ui/icons";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { Icon } from "../../ui/Icon";
import { useMotion } from "../../ui/motion";
import { font, useColors, useTypography } from "../../ui/theme";

export function ConnectionNotice({
  title,
  description,
  icon,
  tone = "neutral",
  onPress,
  actions,
}: {
  title: string;
  description?: string;
  icon: IconName;
  tone?: "neutral" | "warning" | "error";
  onPress?: () => void;
  actions?: ReactNode;
}) {
  const c = useColors();
  const type = useTypography();
  const { toast } = useMotion();
  const iconColor = tone === "warning" ? c.warning : tone === "error" ? c.danger : c.icon;

  const content = (
    <>
      <View style={{ height: type.chrome.lineHeight, justifyContent: "center" }}>
        <Icon name={icon} color={iconColor} />
      </View>
      <View style={layout.copy}>
        <Text style={[type.chrome, { color: c.text, fontFamily: font.semibold }]}>{title}</Text>
        {!!description && <Text style={[type.small, { color: c.muted }]}>{description}</Text>}
      </View>
      {onPress && (
        <View style={{ height: type.chrome.lineHeight, justifyContent: "center" }}>
          <Icon name="chevron-right" size={14} color={c.icon} />
        </View>
      )}
    </>
  );

  return (
    <Animated.View entering={toast.entering} exiting={toast.exiting} style={layout.inset}>
      <View style={[layout.card, { backgroundColor: c.surface, borderColor: c.line }]}>
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={description ? `${title}. ${description}` : title}
            accessibilityHint="Show details"
            accessibilityLiveRegion="polite"
            onPress={onPress}
            style={({ pressed }) => [layout.row, pressed && { backgroundColor: c.pressed }]}
          >
            {content}
          </Pressable>
        ) : (
          <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={layout.row}>
            {content}
          </View>
        )}
        {actions && <View style={layout.actions}>{actions}</View>}
      </View>
    </Animated.View>
  );
}

const layout = StyleSheet.create({
  inset: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: "hidden" },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    minHeight: 48,
    paddingStart: 10,
    paddingEnd: 12,
    paddingVertical: 12,
    gap: 8,
  },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 4, paddingHorizontal: 8, paddingBottom: 8 },
});
