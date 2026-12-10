import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import type { UsageSummaryNote, UsageSummaryRow as Row } from "@canopy/domain/usage-summary";
import { Button } from "../../ui/Button";
import { IconButton } from "../../ui/components";
import { Overlay } from "../../ui/Overlay";
import { SheetCloseButton, SheetDragArea } from "../../ui/SheetDragArea";
import { styles, useColors } from "../../ui/theme";
import { useOpenSettingsSection } from "../settings/navigation";
import { useUsageTypography } from "../providers/usage-typography";
import { UsageSummaryRow } from "./UsageSummaryRow";

/** Full phone width and the shared tablet card, with only the readings scrolling. */
export function UsageSummarySheet({
  open,
  onClose,
  rows,
  notes,
  now,
  allHidden = false,
}: {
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
  const { height } = useWindowDimensions();

  function settings(section: "providers" | "proxies", topic?: string) {
    onClose();
    openSettingsSection(section, topic ? { topic } : section === "proxies" ? { topic: "accounts" } : {});
  }

  return (
    <Overlay visible={open} onClose={onClose} label="Provider limits">
      <View style={{ padding: 12, gap: 12, minHeight: 0, flexShrink: 1 }}>
        <SheetDragArea style={[styles.row, { justifyContent: "space-between" }]}>
          <Text accessibilityRole="header" style={[type.section, { color: c.muted, flex: 1 }]}>
            Provider limits
          </Text>
          <View style={[styles.row, { gap: 4 }]}>
            <IconButton icon="cog-6-tooth" label="Configure limits" onPress={() => settings("providers", "limits")} />
            <SheetCloseButton label="Close provider limits" />
          </View>
        </SheetDragArea>
        <ScrollView
          style={{ maxHeight: Math.min(384, height * 0.5), minHeight: 0, flexGrow: 0, flexShrink: 1 }}
          contentContainerStyle={{ gap: 12 }}
          nestedScrollEnabled
          bounces={false}
        >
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
        </ScrollView>
        <Button
          title="Open provider settings"
          variant="ghost"
          size="sm"
          style={{ justifyContent: "flex-start" }}
          onPress={() => settings("providers")}
        />
      </View>
    </Overlay>
  );
}
