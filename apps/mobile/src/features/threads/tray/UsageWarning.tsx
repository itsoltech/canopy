import { StyleSheet, Text, View } from "react-native";
import type { ProviderUsageWindow } from "@canopy/contracts";
import { usageReset, usageWarningLabel, usageWarningSummary } from "@canopy/domain/provider-usage";
import { Button } from "../../../ui/Button";
import { useColors, useTypography, weightedFont } from "../../../ui/theme";
import { useTone } from "../../../ui/tone";
import { TrayPanel } from "./ComposerTray";
import { TrayIcon } from "./TrayHeader";

const continuationLabel = "Automatic continuation scheduled";

export function UsageWarning({
  windows,
  billing,
  recoveryQueued,
  now,
  onViewUsage,
}: {
  windows: readonly ProviderUsageWindow[];
  billing: string | undefined;
  recoveryQueued: boolean;
  now: number;
  onViewUsage: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const amber = useTone("amber").text;
  const emphasis = [weightedFont(type.small.fontFamily, "medium"), { color: c.text }];

  return (
    <TrayPanel>
      <View style={styles.row}>
        <View style={styles.status} accessibilityLiveRegion="polite">
          <View style={{ minHeight: type.small.lineHeight, justifyContent: "center" }}>
            <TrayIcon name={recoveryQueued ? "clock" : "exclamation-triangle"} color={amber} />
          </View>
          <View style={styles.readings}>
            {billing && <Text style={[type.small, emphasis]}>{billing}</Text>}
            {windows.map((window) => {
              const reset = usageReset(window, false, now);

              return (
                <Text
                  key={`${window.key}:${window.windowMinutes}`}
                  style={[type.small, styles.tabular, { color: c.muted }]}
                >
                  <Text style={emphasis}>{usageWarningSummary(window)}</Text>
                  {` · ${usageWarningLabel(window)}${reset ? ` · ${reset}` : ""}`}
                </Text>
              );
            })}
            {recoveryQueued && <Text style={[type.small, { color: c.soft }]}>{continuationLabel}</Text>}
          </View>
        </View>
        <View style={{ marginStart: "auto" }}>
          <Button title="View usage" size="sm" variant="text" reserveTouchTarget onPress={onViewUsage} />
        </View>
      </View>
    </TrayPanel>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 12,
    minHeight: 48,
    paddingHorizontal: 10,
  },
  status: {
    flexBasis: 208,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: "70%",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingVertical: 4,
  },
  readings: { flex: 1, minWidth: 0, gap: 2 },
  tabular: { fontVariant: ["tabular-nums"] },
});
