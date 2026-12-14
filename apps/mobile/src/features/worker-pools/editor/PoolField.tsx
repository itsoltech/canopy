import { useState } from "react";
import { Field } from "../../../ui/components";
import { SettingsRow } from "../../settings/SettingsGroup";

function parseAmount(text: string, decimal: boolean) {
  const pattern = decimal ? /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/ : /^\d+$/;

  return pattern.test(text) ? Number(text.replace(",", ".")) : NaN;
}

// Keep partial input (including a trailing decimal separator) until the step changes.
// Empty input must never silently remove a budget by becoming zero.
export function PoolNumber({
  title,
  description,
  value,
  onChange,
  decimal = false,
}: {
  title: string;
  description?: string;
  value: number;
  onChange: (value: number) => void;
  decimal?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const raw = Object.is(parseAmount(typed, decimal), value) ? typed : String(value);

  return (
    <SettingsRow title={title} description={description}>
      <Field
        label={title}
        hideLabel
        value={raw}
        maxLength={24}
        inputMode={decimal ? "decimal" : "numeric"}
        onChangeText={(text) => {
          setTyped(text);
          onChange(parseAmount(text, decimal));
        }}
      />
    </SettingsRow>
  );
}
