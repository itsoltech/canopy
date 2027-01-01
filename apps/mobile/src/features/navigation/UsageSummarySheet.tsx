import { Text, View } from "react-native";
import type { UsageSummaryNote, UsageSummaryRow as Row } from "@canopy/domain/usage-summary";
import { Button } from "../../ui/Button";
import { IconButton } from "../../ui/components";
import { PickerPopover, type PickerAnchor } from "../../ui/PickerPopover";
import { useColors } from "../../ui/theme";
import { useOpenSettingsSection } from "../settings/navigation";
import { useUsageTypography } from "../providers/usage-typography";
import { UsageSummaryRow } from "./UsageSummaryRow";

export function UsageSummarySheet({
  anchor,
  open,
  onClose,
  rows,
  notes,
  now,
  allHidden = false,
}: {
  anchor: PickerAnchor;
  open: boolean;
  onClose: () => void;
  rows: readonly Row[];
  notes: readonly UsageSummaryNote[];
  now: number;
  allHidden?: boolean;
}) {
  const c = useColors();
  const type = useUsageTypography();
  const openSettingsSection = useOpenSettingsSection();

  function settings(section: "providers" | "proxies", topic?: string) {
    onClose();
    openSettingsSection(section, topic ? { topic } : section === "proxies" ? { topic: "accounts" } : {});
  }

  return (
    <PickerPopover
      anchor={anchor}
      visible={open}
      onClose={onClose}
      title="Provider limits"
      action={
        <IconButton icon="cog-6-tooth" label="Configure limits" onPress={() => settings("providers", "limits")} />
      }
    >
      <View style={{ padding: 8, gap: 12 }}>
        {rows.map((row) => (
          <UsageSummaryRow key={row.provider} row={row} now={now} />
        ))}
        {!rows.length && allHidden ? (
          <View style={{ gap: 4 }}>
            <Text style={[type.meta, { color: c.muted }]}>All reported limits are hidden.</Text>
            <Button title="Choose limits" variant="text" size="sm" onPress={() => settings("providers", "limits")} />
          </View>
        ) : !rows.length && !notes.length ? (
          <Text style={[type.meta, { color: c.muted }]}>No limits reported yet.</Text>
        ) : null}
        {notes.map((note) => (
          <View key={note.proxyId} style={{ gap: 4 }}>
            <Text accessibilityLiveRegion={note.checking ? "polite" : "none"} style={[type.meta, { color: c.muted }]}>
              {note.text}
            </Text>
            {note.checking ? null : (
              <Button title="Check proxy settings" variant="text" size="sm" onPress={() => settings("proxies")} />
            )}
          </View>
        ))}
        <Button
          title="Open provider settings"
          variant="ghost"
          size="sm"
          style={{ justifyContent: "flex-start" }}
          onPress={() => settings("providers")}
        />
      </View>
    </PickerPopover>
  );
}
