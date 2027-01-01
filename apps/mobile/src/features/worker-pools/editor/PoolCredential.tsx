import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { Credential } from "@canopy/domain/pool-editor";
import { Button, Field, IconButton, Notice } from "../../../ui/components";
import { SettingsRow, SettingToggle } from "../../settings/SettingsGroup";

interface Props {
  field: Credential;
  stored: boolean;
  disabled?: boolean;
  value?: string;
  onChange: (value: string | undefined) => void;
}

export function PoolCredential(props: Props) {
  const { field, stored, value, onChange, disabled } = props;
  const optional = field.key === "sessionToken";
  const removing = optional && stored && value === "";
  const title = optional ? `${field.label} (optional)` : field.label;

  if (field.multiline) return <FileCredential {...props} />;

  return (
    <>
      <SettingsRow title={title}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Field
              label={title}
              hideLabel
              value={value ?? ""}
              editable={!removing && !disabled}
              placeholder={removing ? "Remove on save" : stored ? "Saved" : undefined}
              secureTextEntry
              autoComplete="off"
              textContentType="none"
              importantForAutofill="noExcludeDescendants"
              autoCorrect={false}
              spellCheck={false}
              autoCapitalize="none"
              smartInsertDelete={false}
              onChangeText={(text) => onChange(text || undefined)}
            />
          </View>
          <IconButton
            icon="x-mark"
            label={`Clear new value for ${field.label}`}
            disabled={!value || disabled}
            onPress={() => onChange(undefined)}
          />
        </View>
      </SettingsRow>
      {optional && stored && (
        <SettingToggle
          title="Remove saved session token"
          disabled={disabled}
          value={removing}
          onChange={(checked) => onChange(checked ? "" : undefined)}
        />
      )}
    </>
  );
}

// A secure native text input drops line breaks. Keep file contents out of the input entirely.
function FileCredential({ field, stored, value, onChange, disabled }: Props) {
  const [pasting, setPasting] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  // A clipboard permission prompt can outlive the selected provider or wizard step.
  useLayoutEffect(
    () => () => {
      pending.current = false;
    },
    [],
  );

  async function paste() {
    if (pending.current) return;
    pending.current = true;
    setPasting(true);
    setError("");

    try {
      const text = await Clipboard.getStringAsync();

      if (!pending.current) return;

      if (text) onChange(text);
      else setError("Nothing to paste. Copy the file contents and allow paste access, then retry.");
    } catch {
      setError("Could not paste the file contents. Check clipboard access, then retry.");
    } finally {
      pending.current = false;
      setPasting(false);
    }
  }

  return (
    <SettingsRow
      title={field.label}
      description={value ? "Value pasted" : stored ? "Saved" : "Include all lines of the file."}
      inlineControl="wrap"
      control={
        value ? (
          <Button
            size="sm"
            disabled={disabled}
            title="Clear value"
            label={`Clear value for ${field.label}`}
            onPress={() => onChange(undefined)}
          />
        ) : (
          <Button
            size="sm"
            disabled={disabled}
            title="Paste value"
            label={`Paste value for ${field.label}`}
            busy={pasting}
            onPress={() => void paste()}
          />
        )
      }
    >
      {error ? <Notice error>{error}</Notice> : null}
    </SettingsRow>
  );
}
