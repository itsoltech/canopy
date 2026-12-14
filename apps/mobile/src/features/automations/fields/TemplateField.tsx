import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { fieldsFor, templateVariables } from "@canopy/domain/automation-choices";
import type { Trigger } from "@canopy/domain/automations";
import { Button, Field, Notice } from "../../../ui/components";
import { PickerSheet } from "../../../ui/Picker";
import { usePickerAnchor } from "../../../ui/PickerPopover";
import { font, useColors, useTypography } from "../../../ui/theme";

export function TemplateField({
  trigger,
  value,
  title = false,
  required = false,
  onChange,
}: {
  trigger: Trigger;
  value: string;
  title?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const input = useRef<TextInputInstance>(null);
  const anchor = usePickerAnchor();
  const selection = useRef({ start: value.length, end: value.length });
  const [range, setRange] = useState<{ start: number; end: number }>();
  const caret = useRef<number | undefined>(undefined);
  const [tooLong, setTooLong] = useState(false);
  const label = title ? "Thread title" : "Message";
  const variables = fieldsFor(trigger);
  const missing = templateVariables(value).find(({ field }) => !variables.some((item) => item.value === field));
  const maxLength = title ? 200 : 16_000;

  function insert(token: string) {
    if (!range) return;
    const updated = value.slice(0, range.start) + token + value.slice(range.end);
    setTooLong(updated.length > maxLength);

    if (updated.length > maxLength) return;
    caret.current = range.start + token.length;
    onChange(updated);
  }

  function restoreFocus() {
    const next = caret.current;

    if (next === undefined) return;
    caret.current = undefined;
    selection.current = { start: next, end: next };
    input.current?.focus();
    input.current?.setSelection(next, next);
  }

  return (
    <View style={styles.group}>
      <View style={styles.header}>
        <Text style={[type.body, { fontFamily: font.medium, color: c.text }]}>{label}</Text>
        <Button
          ref={anchor}
          variant="text"
          size="sm"
          title="Insert variable"
          label={title ? "Insert variable in title" : "Insert variable in message"}
          onPress={() => setRange(selection.current)}
        />
      </View>
      <Field
        ref={input}
        label={label}
        hideLabel
        value={value}
        maxLength={maxLength}
        placeholder={title && !required ? "Optional" : undefined}
        multiline={!title}
        returnKeyType={title ? "done" : "default"}
        submitBehavior={title ? "blurAndSubmit" : "newline"}
        style={!title && styles.message}
        onSelectionChange={(event) => {
          selection.current = event.nativeEvent.selection;
        }}
        onChangeText={(text) => {
          setTooLong(false);
          onChange(text);
        }}
      />
      {tooLong && <Notice error>This variable won’t fit. Shorten the text first.</Notice>}
      {missing && <Notice>This trigger leaves {missing.token} empty. Replace it or change the trigger.</Notice>}
      <PickerSheet
        anchor={anchor}
        visible={!!range}
        title="Insert variable"
        sections={[
          {
            options: variables.map((field) => ({
              value: "{{" + field.value + "}}",
              label: field.label,
              suffix: "{{" + field.value + "}}",
            })),
          },
        ]}
        onSelect={insert}
        onClose={() => setRange(undefined)}
        onDismiss={restoreFocus}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 8,
  },
  message: { minHeight: 128, maxHeight: 240, textAlignVertical: "top" },
});
