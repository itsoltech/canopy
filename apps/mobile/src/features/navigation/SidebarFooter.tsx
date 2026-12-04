import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { useOpenSettingsSection } from "../settings/navigation";
import type { ui } from "@canopy/contracts";
import type { StreamState } from "./ConnectionStatus";
import { StatusDot } from "../../ui/Badge";
import { IconButton } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import { AppUpdatesButton } from "../updates/AppUpdatesButton";
import { habitSuggestionLabel, usePendingHabitReviews } from "../settings/memory-habits";
import { SidebarFooterStatus } from "./SidebarFooterStatus";

export function SidebarFooter({ workers, stream }: { workers: ui.Worker[]; stream: StreamState }) {
  const openSettingsSection = useOpenSettingsSection();
  const c = useColors();
  const [compact, setCompact] = useState(true);
  const online = workers.filter((worker) => worker.online).length;
  const pendingHabits = usePendingHabitReviews();

  return (
    <View
      onLayout={(event) => setCompact(event.nativeEvent.layout.width < 330)}
      style={[
        styles.row,
        {
          borderTopWidth: 1,
          borderTopColor: c.line,
          padding: 8,
          paddingHorizontal: compact ? 4 : 8,
          flexWrap: "wrap",
          columnGap: 4,
          rowGap: 0,
        },
      ]}
    >
      <View style={[styles.row, { gap: 4 }]}>
        <View>
          <IconButton
            icon="cog-6-tooth"
            label={pendingHabits ? `Settings, ${habitSuggestionLabel(pendingHabits)} to review` : "Settings"}
            onPress={() => openSettingsSection("general")}
          />
          {pendingHabits > 0 && (
            <View pointerEvents="none" style={{ position: "absolute", top: 5, right: 5 }}>
              <StatusDot tone="amber" />
            </View>
          )}
        </View>
        {/* The table's outer border and dividers give it more ink than the other footer glyphs. */}
        <IconButton icon="table-cells" iconSize={15} label="Open usage" onPress={() => router.navigate("/usage")} />
        <IconButton icon="calendar-days" label="Open activity" onPress={() => router.navigate("/activity")} />
        <AppUpdatesButton />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Workers online"
          accessibilityValue={{ text: `${online} of ${workers.length}` }}
          onPress={() => openSettingsSection("workers")}
          style={[styles.row, { minHeight: 44, gap: 0 }]}
        >
          <View style={{ width: 40, alignItems: "center" }}>
            <Icon name="server" color={c.icon} />
          </View>
          {!compact && (
            <Text numberOfLines={1} style={[styles.meta, { color: c.muted, maxWidth: 64, paddingEnd: 4 }]}>
              {online}/{workers.length}
            </Text>
          )}
        </Pressable>
      </View>
      <SidebarFooterStatus workers={workers} stream={stream} />
    </View>
  );
}
