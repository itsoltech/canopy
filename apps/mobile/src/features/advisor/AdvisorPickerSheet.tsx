import type { AdvisorConfig } from "@canopy/contracts";
import { View } from "react-native";
import { advisorCopy } from "@canopy/ui/advisor";
import { ModelPickerSheet } from "../models/ModelPicker";
import type { ModelSection } from "../models/catalog";
import { AdvisorEffortRow } from "./AdvisorEffortRow";
import { AdvisorReviewSwitches } from "./AdvisorReviewSwitches";
import { advisorChoice, advisorConfig, advisorName, advisorOn } from "./advisor";

/**
 * The new thread's advisor: the defaults' (`inherited`, while `value` is unset), off or a model, and under the list
 * its effort and automatic review (web: the advisor pill).
 */
export function AdvisorPickerSheet({
  visible,
  onClose,
  sections,
  value,
  inherited,
  disabled,
  onChange,
}: {
  visible: boolean;
  onClose: () => void;
  sections: ModelSection[];
  value: AdvisorConfig | undefined;
  inherited: AdvisorConfig | undefined;
  disabled?: boolean;
  /** Undefined = the defaults. */
  onChange: (next: AdvisorConfig | undefined) => void;
}) {
  const effective = value ?? inherited;
  const chosen = advisorChoice(effective, sections);
  const inheritedName = advisorName(inherited, advisorChoice(inherited, sections)) || advisorCopy.off;

  return (
    <ModelPickerSheet
      title={advisorCopy.pick}
      visible={visible && !disabled}
      onClose={onClose}
      sections={sections}
      showProfile={sections.length > 1}
      value={value ? chosen?.key : undefined}
      choices={[
        { key: "inherit", label: advisorCopy.inherit, description: inheritedName },
        { key: "off", label: advisorCopy.off, description: advisorCopy.offDetail },
      ]}
      choice={!value ? "inherit" : advisorOn(value) ? undefined : "off"}
      // A model keeps the sheet open for its own settings; Off and the defaults close it.
      closeOnSelect={false}
      onChoice={(key) => {
        if (!disabled) onChange(key === "inherit" ? undefined : advisorConfig());
        onClose();
      }}
      onSelect={(next) => {
        if (!disabled) onChange(advisorConfig(next, effective));
      }}
      footer={
        advisorOn(effective) && (
          <View>
            <AdvisorEffortRow value={effective} choice={chosen} disabled={disabled} onChange={onChange} />
            <AdvisorReviewSwitches value={effective} disabled={disabled} onChange={onChange} withHints />
          </View>
        )
      }
    />
  );
}
