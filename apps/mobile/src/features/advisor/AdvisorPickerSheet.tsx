import type { AdvisorConfig } from "@canopy/contracts";
import { advisorCopy } from "@canopy/ui/advisor";
import { ModelPickerSheet } from "../models/ModelPicker";
import type { ModelSection } from "../models/catalog";
import { AdvisorReviewSwitches } from "./AdvisorReviewSwitches";
import { advisorChoice, advisorConfig, advisorName, advisorOn } from "./advisor";

/**
 * The new thread's advisor: the defaults' (`inherited`, while `value` is unset), off or a model, and under the list
 * its automatic review (web: the advisor pill).
 */
export function AdvisorPickerSheet({
  visible,
  onClose,
  sections,
  value,
  inherited,
  onChange,
}: {
  visible: boolean;
  onClose: () => void;
  sections: ModelSection[];
  value: AdvisorConfig | undefined;
  inherited: AdvisorConfig | undefined;
  /** Undefined = the defaults. */
  onChange: (next: AdvisorConfig | undefined) => void;
}) {
  const chosen = advisorChoice(value, sections);
  const effective = value ?? inherited;
  const inheritedName = advisorName(inherited, advisorChoice(inherited, sections)) || advisorCopy.off;

  return (
    <ModelPickerSheet
      title={advisorCopy.pick}
      visible={visible}
      onClose={onClose}
      sections={sections}
      showProfile={sections.length > 1}
      value={chosen?.key}
      choices={[
        { key: "inherit", label: advisorCopy.inherit, description: inheritedName },
        { key: "off", label: advisorCopy.off, description: advisorCopy.offDetail },
      ]}
      choice={!value ? "inherit" : advisorOn(value) ? undefined : "off"}
      // A model keeps the sheet open for its automatic review switches; Off and the defaults close it.
      closeOnSelect={false}
      onChoice={(key) => {
        onChange(key === "inherit" ? undefined : advisorConfig());
        onClose();
      }}
      onSelect={(next) => onChange(advisorConfig(next, effective))}
      footer={advisorOn(effective) && <AdvisorReviewSwitches value={effective} onChange={onChange} withHints />}
    />
  );
}
