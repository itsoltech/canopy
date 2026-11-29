import { useState } from "react";
import { Text, View } from "react-native";
import { Button } from "../../ui/components";
import { TextInput } from "../../ui/TextInput";
import { styles, useColors, useTypography } from "../../ui/theme";
import { SettingsGroup, SettingsRow, SettingToggle } from "./SettingsGroup";
import { ResetSetting } from "./ResetSetting";

const maxDays = 36500;
const dayRange = `Enter a whole number from 1 to ${maxDays.toLocaleString("en-US")} days.`;

export function ThreadArchiveDaysForm({
  group,
  toggle,
  duration,
  notes,
  saved,
  defaultDays,
  disabled: locked,
  onSave,
}: {
  group: { title: string; description: string };
  toggle: { title: string; description: string; resetLabel: string };
  duration: { title: string; label: string };
  notes: readonly string[];
  saved: number;
  defaultDays: number;
  disabled: boolean;
  onSave: (days: number) => Promise<boolean>;
}) {
  const c = useColors();
  const type = useTypography();
  const [draft, setDraft] = useState<{ enabled: boolean; days: string }>();
  const [pending, setPending] = useState(false);
  const fallback = String(defaultDays);
  const value = draft ?? { enabled: saved > 0, days: saved > 0 ? String(saved) : fallback };
  const parsed = Number(value.days);
  const validDays = /^\d+$/.test(value.days) && Number.isInteger(parsed) && parsed >= 1 && parsed <= maxDays;
  const valid = !value.enabled || validDays;
  const days = value.enabled ? parsed : 0;
  const disabled = locked || pending;

  async function save() {
    if (disabled || !valid || days === saved) return;
    setPending(true);

    try {
      if (await onSave(days)) setDraft(undefined);
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsGroup title={group.title} description={group.description}>
      <SettingToggle
        title={toggle.title}
        description={toggle.description}
        value={value.enabled}
        disabled={disabled}
        onChange={(enabled) => setDraft({ enabled, days: validDays ? value.days : fallback })}
        accessory={
          <ResetSetting
            label={toggle.resetLabel}
            changed={value.enabled}
            disabled={disabled}
            onReset={() => setDraft({ enabled: false, days: fallback })}
          />
        }
      />
      <SettingsRow
        title={duration.title}
        control={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <TextInput
              accessibilityLabel={duration.label}
              accessibilityHint={dayRange}
              keyboardType="number-pad"
              value={value.days}
              onChangeText={(days) => setDraft({ ...value, days })}
              editable={!disabled && value.enabled}
              autoCorrect={false}
              style={[
                styles.input,
                type.body,
                {
                  flex: 1,
                  minWidth: 80,
                  color: c.text,
                  borderColor: c.line,
                  backgroundColor: c.surface,
                  opacity: value.enabled ? 1 : 0.5,
                },
              ]}
            />
            <Text style={[type.meta, { color: c.muted }]}>days</Text>
          </View>
        }
      >
        {notes.map((note) => (
          <Text key={note} style={[type.meta, { color: c.muted }]}>
            {note}
          </Text>
        ))}
        <Text accessibilityLiveRegion="polite" style={[type.meta, { minHeight: 20, color: c.danger }]}>
          {!valid ? dayRange : ""}
        </Text>
        <View style={{ alignItems: "flex-end" }}>
          <Button
            title="Save"
            busy={pending}
            disabled={disabled || !valid || days === saved}
            onPress={() => void save()}
          />
        </View>
      </SettingsRow>
    </SettingsGroup>
  );
}
