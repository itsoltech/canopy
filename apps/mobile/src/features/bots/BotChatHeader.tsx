import { router } from "expo-router";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { useLayout } from "../../state/layout";
import { IconButton } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { SidebarToggle } from "../navigation/SidebarToggle";
import { BotAvatar } from "./BotAvatar";

const inlineProfile = Platform.OS === "android";

export function BotChatHeader({
  bot,
  state,
  event,
  alive,
  syncing,
  onDetails,
}: {
  bot: bots.Bot | undefined;
  state: MascotState;
  event: string | undefined;
  alive: boolean;
  syncing: boolean;
  onDetails: () => void;
}) {
  const { wide } = useLayout();
  const c = useColors();
  const type = useTypography();
  const name = bot?.configuration?.name || "Bot";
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
        {bot ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View profile for ${name}`}
            onPress={onDetails}
            style={({ pressed }) => [
              layout.profile,
              inlineProfile && [layout.capsule, glass],
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <BotAvatar bot={bot} state={state} event={event} size={inlineProfile ? 28 : 48} alive={alive} />
            <View style={inlineProfile ? layout.inlineName : [layout.nameplate, glass]}>
              <Text numberOfLines={1} style={[inlineProfile ? type.body : type.small, { color: c.text }]}>
                {name}
              </Text>
            </View>
          </Pressable>
        ) : (
          <Skeleton style={inlineProfile ? layout.inlinePlaceholder : layout.placeholder} />
        )}
        {syncing && <Text style={[type.meta, { color: c.muted }]}>Syncing…</Text>}
      </View>
      {(!bot || !inlineProfile) && (
        <View pointerEvents="box-none" style={[layout.side, !bot && glass]}>
          {!bot && <IconButton icon="information-circle" label="Bot details" onPress={onDetails} />}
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
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderRadius: 24,
  },
  placeholder: { width: 64, height: 68, borderRadius: 24 },
});
