import type { PickerAnchor } from "../../ui/PickerPopover";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { IconButton } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { ChatHeaderFrame, inlineChatIdentity, useChatHeaderGlass } from "./ChatHeaderFrame";

export function ChatIdentityHeader({
  ref,
  name,
  label,
  onPress,
  renderAvatar,
  loading = false,
  fallbackAction,
  subtitle,
  compact,
}: {
  ref?: PickerAnchor;
  name: string;
  label: string;
  onPress: () => void;
  renderAvatar?: ((size: number) => ReactNode) | undefined;
  loading?: boolean;
  fallbackAction?: string | undefined;
  subtitle?: string | undefined;
  compact?: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const glass = useChatHeaderGlass();
  const inlineProfile = inlineChatIdentity || compact;

  // Keep the iOS feed inset stable as the floating profile collapses while reading.
  const [expandedHeight, setExpandedHeight] = useState(0);

  return (
    <ChatHeaderFrame
      trailing={
        fallbackAction && <IconButton icon="information-circle" label={fallbackAction} onPress={onPress} round />
      }
    >
      <View
        pointerEvents="box-none"
        style={[layout.slot, compact && !inlineChatIdentity && { minHeight: expandedHeight }]}
        onLayout={
          compact === false && !inlineChatIdentity && renderAvatar
            ? (event) => setExpandedHeight(event.nativeEvent.layout.height)
            : undefined
        }
      >
        {loading ? (
          <Skeleton style={inlineProfile ? layout.inlinePlaceholder : layout.placeholder} />
        ) : (
          <Pressable
            ref={ref}
            disabled={!renderAvatar}
            accessibilityRole={renderAvatar ? "button" : "header"}
            accessibilityLabel={label}
            accessibilityValue={subtitle ? { text: subtitle } : undefined}
            onPress={onPress}
            style={({ pressed }) => [
              layout.profile,
              inlineProfile && [layout.capsule, glass],
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            {renderAvatar?.(inlineProfile ? 28 : 48)}
            <View style={inlineProfile ? layout.inlineName : [layout.nameplate, glass]}>
              <Text numberOfLines={1} style={[inlineProfile ? type.body : type.small, { color: c.text }]}>
                {name}
              </Text>
              {!!subtitle && (
                <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
                  {subtitle}
                </Text>
              )}
            </View>
          </Pressable>
        )}
      </View>
    </ChatHeaderFrame>
  );
}

const layout = StyleSheet.create({
  slot: { maxWidth: "100%", alignItems: "center" },
  capsule: { flexDirection: "row", minHeight: 44, gap: 6, paddingStart: 10, paddingEnd: 14, borderRadius: 24 },
  inlineName: { flexShrink: 1 },
  inlinePlaceholder: { width: 100, height: 44, borderRadius: 22 },
  profile: { maxWidth: "100%", alignItems: "center", minWidth: 48 },
  nameplate: {
    maxWidth: "100%",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderRadius: 24,
  },
  placeholder: { width: 64, height: 68, borderRadius: 24 },
});
