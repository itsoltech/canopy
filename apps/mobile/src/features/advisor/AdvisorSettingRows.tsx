import { useState } from "react";
import type { AdvisorConfig } from "@canopy/contracts";
import { advisorCopy } from "@canopy/ui/advisor";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { ModelPickerSheet } from "../models/ModelPicker";
import type { ModelSection } from "../models/catalog";
import { SettingSelectRow, SettingToggle } from "../settings/SettingsGroup";
import { ResetSetting } from "../settings/ResetSetting";
import { advisorChoice, advisorConfig, advisorName, advisorOn } from "./advisor";

/**
 * The advisor's model and automatic review as rows of its own "Advisor" group (web: AdvisorPicker + AdvisorReview). `value` undefined =
 * inherit `inherited` when `inheritable` (a project's defaults), else off.
 */
export function AdvisorSettingRows({
  value,
  inherited,
  inheritable = false,
  sections,
  disabled,
  onChange,
}: {
  value: AdvisorConfig | undefined;
  inherited?: AdvisorConfig | undefined;
  inheritable?: boolean;
  sections: ModelSection[];
  disabled?: boolean;
  /** Undefined = inherit. */
  onChange: (next: AdvisorConfig | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const effective = value ?? (inheritable ? inherited : undefined);
  const chosen = advisorChoice(effective, sections);
  const name = advisorName(effective, chosen) || advisorCopy.off;
  const inheriting = inheritable && !value;
  // The default's own name, also while this value overrides it.
  const inheritedName = advisorName(inherited, advisorChoice(inherited, sections)) || advisorCopy.off;

  return (
    <>
      <SettingSelectRow
        title={advisorCopy.modelTitle}
        label={advisorCopy.modelLabel}
        accessory={
          <ResetSetting
            label="Reset advisor model to default"
            changed={inheritable ? value !== undefined : advisorOn(value)}
            disabled={disabled}
            onReset={() => onChange(undefined)}
          />
        }
        value={inheriting ? `${advisorCopy.inherit} (${inheritedName})` : name}
        leading={advisorOn(effective) ? <ProviderIcon provider={effective.provider} size={16} /> : undefined}
        expanded={open}
        onPress={() => setOpen(true)}
        disabled={disabled}
      />
      {advisorOn(value) && (
        <SettingToggle
          title={advisorCopy.reviewTitle}
          description={advisorCopy.reviewHint}
          accessory={
            <ResetSetting
              label="Reset automatic review to off"
              changed={value.automaticReview}
              disabled={disabled}
              onReset={() => onChange({ ...value, automaticReview: false })}
            />
          }
          value={value.automaticReview}
          disabled={disabled}
          onChange={(automaticReview) => onChange({ ...value, automaticReview })}
        />
      )}
      <ModelPickerSheet
        title={advisorCopy.pick}
        visible={open}
        onClose={() => setOpen(false)}
        sections={sections}
        showProfile={sections.length > 1}
        value={value ? chosen?.key : undefined}
        choices={[
          ...(inheritable ? [{ key: "inherit", label: advisorCopy.inherit, description: inheritedName }] : []),
          { key: "off", label: advisorCopy.off, description: advisorCopy.offDetail },
        ]}
        choice={inheriting ? "inherit" : !advisorOn(value) ? "off" : undefined}
        onChoice={(key) => onChange(key === "inherit" ? undefined : advisorConfig(undefined, false))}
        onSelect={(next) =>
          onChange(advisorConfig(next, value?.automaticReview ?? effective?.automaticReview ?? false))
        }
      />
    </>
  );
}
