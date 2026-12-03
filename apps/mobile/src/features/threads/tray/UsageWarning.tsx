import { Text } from "react-native";
import type { ProviderUsageWindow } from "@canopy/contracts";
import { usageReset, usageWarningLabel, usageWarningSummary } from "@canopy/domain/provider-usage";
import { useColors, useTypography, weightedFont } from "../../../ui/theme";
import { useTone } from "../../../ui/tone";
import { TrayPanel } from "./ComposerTray";
import { TrayHeader, TrayIcon } from "./TrayHeader";

const continuationLabel = "Automatic continuation scheduled";

function usedPercent(window: ProviderUsageWindow) {
  return window.reached ? 100 : (window.usedPercent ?? -1);
}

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

  const primary = windows.reduce<ProviderUsageWindow | undefined>(
    (current, window) => (!current || usedPercent(window) > usedPercent(current) ? window : current),
    undefined,
  );

  const summary = billing ?? (primary ? usageWarningSummary(primary) : continuationLabel);

  const detail =
    primary && !billing
      ? [usageWarningLabel(primary), usageReset(primary, false, now)].filter(Boolean).join(" · ")
      : "";

  const additional = windows.length - (primary && !billing ? 1 : 0);

  const reading = detail ? `${summary} · ${detail}` : summary.replace(/\.$/, "");

  const label = [
    "View usage",
    reading,
    additional > 0 ? `${additional} more ${additional === 1 ? "limit warning" : "limit warnings"}` : "",
    recoveryQueued && (billing || primary) ? continuationLabel : "",
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <TrayPanel>
      <TrayHeader label={label} opens="sheet" onPress={onViewUsage}>
        <TrayIcon name={recoveryQueued ? "clock" : "exclamation-triangle"} color={amber} />
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={1}
          style={[type.small, { flex: 1, minWidth: 0, color: c.muted, fontVariant: ["tabular-nums"] }]}
        >
          <Text style={[weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}>{summary}</Text>
          {detail ? ` · ${detail}` : ""}
        </Text>
        {additional > 0 && (
          <Text numberOfLines={1} style={[type.meta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
            +{additional}
          </Text>
        )}
      </TrayHeader>
    </TrayPanel>
  );
}
