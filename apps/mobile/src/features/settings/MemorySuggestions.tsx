import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { noteScopeLabel } from "@canopy/domain/memory-scopes";
import { Icon } from "../../ui/Icon";
import { font, useColors, useTypography } from "../../ui/theme";
import { SettingsGroup } from "./SettingsGroup";
import { evidenceLabel, noteActions, reviewableNotes, type MemorySuggestion } from "./memory-habits";

export const MemorySuggestions = memo(function MemorySuggestions({
  snapshot,
  onOpen,
}: {
  snapshot: ui.MemoryHabitsSnapshot;
  onOpen: (target: MemorySuggestion) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const notes = reviewableNotes(snapshot);

  if (!snapshot.suggestions.length && !notes.length)
    return (
      <SettingsGroup title="Suggestions">
        <Text style={[type.chrome, { color: c.muted }]}>No suggestions to review</Text>
      </SettingsGroup>
    );

  return (
    <>
      {!!snapshot.suggestions.length && (
        <SettingsGroup title={snapshot.noteReview ? "Habit suggestions" : "Suggestions"}>
          {snapshot.suggestions.map((suggestion) => (
            <SuggestionRow
              key={suggestion.id}
              title={suggestion.rule}
              metadata={[
                suggestion.suspended ? "Suspended" : "",
                evidenceLabel(suggestion.evidenceCount),
                suggestion.projectName,
              ]
                .filter(Boolean)
                .join(" · ")}
              onPress={() => onOpen({ kind: "habit", suggestion })}
            />
          ))}
        </SettingsGroup>
      )}
      {!!notes.length && (
        <SettingsGroup
          title="Note suggestions"
          description={notes.length === 50 ? "Canopy shows up to 50 note suggestions at a time." : undefined}
        >
          {notes.map((suggestion) => (
            <SuggestionRow
              key={suggestion.id}
              title={suggestion.note.title}
              metadata={`${noteActions[suggestion.action]} · ${noteScopeLabel(suggestion.note)}`}
              onPress={() => onOpen({ kind: "note", suggestion })}
            />
          ))}
        </SettingsGroup>
      )}
    </>
  );
});

function SuggestionRow({ title, metadata, onPress }: { title: string; metadata: string; onPress: () => void }) {
  const c = useColors();
  const type = useTypography();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={{ text: metadata }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        gap: 8,
        backgroundColor: pressed ? c.pressed : "transparent",
      })}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={3} style={[type.chrome, { color: c.text, fontFamily: font.medium }]}>
          {title}
        </Text>
        <Text numberOfLines={2} style={[type.meta, { color: c.muted }]}>
          {metadata}
        </Text>
      </View>
      <Icon name="chevron-right" color={c.faint} />
    </Pressable>
  );
}
