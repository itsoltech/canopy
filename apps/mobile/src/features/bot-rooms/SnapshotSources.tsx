import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";

/** The replies one synthesis was, or would be, written from. Each source opens its message. */
export function SnapshotSources({
  label,
  revision,
  sources,
  missing,
  entries,
  author,
  onJump,
}: {
  label: string;
  revision: number;
  sources: readonly ui.BotRoomSource[];
  missing: readonly string[];
  entries: ReadonlyMap<string, ui.BotRoomEntry>;
  author: (id: string) => string;
  onJump: (entryId: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const quiet = [type.small, { color: c.muted }];

  return (
    <SettingsDisclosure title={`${label} · version ${revision}`}>
      <View style={{ gap: 8, paddingLeft: 20 }}>
        {sources.map((source) => {
          const entry = entries.get(source.entryId);

          const name = entry
            ? entry.kind === "workspace_report"
              ? "Canopy"
              : author(entry.authorBotId)
            : "Earlier reply";

          return (
            <Pressable
              key={source.entryId}
              accessibilityRole="link"
              accessibilityHint="Shows this reply"
              hitSlop={8}
              onPress={() => onJump(source.entryId)}
              style={({ pressed }) => ({ alignSelf: "flex-start", opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={[type.small, { color: c.soft, textDecorationLine: "underline" }]}>
                {name} · version {source.revision}
              </Text>
            </Pressable>
          );
        })}
        {!sources.length && <Text style={quiet}>No replies received.</Text>}
        {missing.length > 0 && <Text style={quiet}>Missing replies · {missing.map(author).join(", ")}</Text>}
      </View>
    </SettingsDisclosure>
  );
}
