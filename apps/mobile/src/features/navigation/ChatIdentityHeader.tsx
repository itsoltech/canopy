import type { ReactNode } from "react";
import { router } from "expo-router";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useLayout } from "../../state/layout";
import { IconButton } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { SidebarToggle } from "./SidebarToggle";

const inlineProfile = Platform.OS === "android";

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
  const { wide } = useLayout();
  const c = useColors();
  const type = useTypography();
  const glass = { borderWidth: StyleSheet.hairlineWidth, backgroundColor: `${c.surface}dc`, borderColor: c.ring };

  return (
    <View pointerEvents="box-none" style={layout.header}>
      <View style={[layout.side, glass]}>
        {wide ? (
          <SidebarToggle />
        ) : (
          <IconButton
            icon="chevron-left"
            label="Back"
            iconSize={20}
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          />
        )}
      </View>
      <View pointerEvents="box-none" style={[layout.center, inlineProfile && layout.leading]}>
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
      </View>
      {(fallbackAction || !inlineProfile) && (
        <View pointerEvents="box-none" style={[layout.side, fallbackAction && glass]}>
          {!!fallbackAction && <IconButton icon="information-circle" label={fallbackAction} onPress={onPress} />}
        </View>
      )}
    </View>
  );
}

const layout = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
  },
  side: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
  },
  center: { flex: 1, minWidth: 0, alignItems: "center", gap: 2 },
  leading: { alignItems: "flex-start" },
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
