import { useState } from "react";
import type { AdvisorConfig } from "@canopy/contracts";
import { EffortPickerSheet } from "../models/ModelPicker";
import { effortLabel, type ModelChoice } from "../models/catalog";
import { SettingSelectRow } from "../settings/SettingsGroup";

const label = "Advisor reasoning effort";

export function AdvisorEffortRow({
  value,
  choice,
  disabled,
  onChange,
}: {
  value: AdvisorConfig;
  choice: ModelChoice | undefined;
  disabled?: boolean;
  onChange: (value: AdvisorConfig) => void;
}) {
  const [open, setOpen] = useState(false);

  if (!choice?.efforts.length && !value.effort) return null;

  return (
    <SettingSelectRow
      title="Reasoning effort"
      label={label}
      value={effortLabel(value.effort)}
      expanded={open}
      disabled={disabled}
      onPress={() => setOpen(true)}
    >
      <EffortPickerSheet
        title={label}
        visible={open}
        onClose={() => setOpen(false)}
        choice={choice && { efforts: choice.efforts }}
        value={value.effort}
        defaultOption="Use provider default"
        onSelect={(effort) => {
          if (!disabled && effort !== value.effort) onChange({ ...value, effort });
        }}
      />
    </SettingSelectRow>
  );
}
