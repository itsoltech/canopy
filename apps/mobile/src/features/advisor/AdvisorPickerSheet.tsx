import { Text, View } from "react-native";
import type { AdvisorConfig } from "@canopy/contracts";
import { advisorCopy } from "@canopy/ui/advisor";
import { Switch } from "../../ui/Switch";
import { styles, useColors, useTypography } from "../../ui/theme";
import { ModelPickerSheet } from "../models/ModelPicker";
import type { ModelSection } from "../models/catalog";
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
  const c = useColors();
  const type = useTypography();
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
      // A model keeps the sheet open for its automatic review switch; Off and the defaults close it.
      closeOnSelect={false}
      onChoice={(key) => {
        onChange(key === "inherit" ? undefined : advisorConfig(undefined, false));
        onClose();
      }}
      onSelect={(next) => onChange(advisorConfig(next, effective?.automaticReview ?? false))}
      footer={
        advisorOn(effective) ? (
          <View style={[styles.row, { minHeight: 48, paddingHorizontal: 16, gap: 12 }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[type.chrome, { color: c.text }]}>{advisorCopy.review}</Text>
              <Text style={[type.meta, { color: c.muted }]}>{advisorCopy.reviewHint}</Text>
            </View>
            <Switch
              size="sm"
              label={advisorCopy.review}
              value={effective.automaticReview}
              onChange={(automaticReview) => onChange({ ...effective, automaticReview })}
            />
          </View>
        ) : undefined
      }
    />
  );
}
