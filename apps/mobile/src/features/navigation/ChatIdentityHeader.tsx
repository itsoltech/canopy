import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { IconButton } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { ChatHeaderFrame, inlineChatIdentity as inlineProfile, useChatHeaderGlass } from "./ChatHeaderFrame";

export function ChatIdentityHeader({
  name,
  label,
  onPress,
  renderAvatar,
  loading = false,
  fallbackAction,
  subtitle,
  status,
}: {
  name: string;
  label: string;
  onPress: () => void;
  renderAvatar?: ((size: number) => ReactNode) | undefined;
  loading?: boolean;
  fallbackAction?: string | undefined;
  subtitle?: string | undefined;
  status?: string | undefined;
}) {
  const c = useColors();
  const type = useTypography();
  const glass = useChatHeaderGlass();

  return (
    <ChatHeaderFrame
      trailing={
        fallbackAction && <IconButton icon="information-circle" label={fallbackAction} onPress={onPress} round />
      }
    >
      {loading ? (
        <Skeleton style={inlineProfile ? layout.inlinePlaceholder : layout.placeholder} />
      ) : (
        <Pressable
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
      {!!status && <Text style={[type.meta, { color: c.muted }]}>{status}</Text>}
    </ChatHeaderFrame>
  );
}

const layout = StyleSheet.create({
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
