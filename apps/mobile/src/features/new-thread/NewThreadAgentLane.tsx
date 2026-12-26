import { useState } from "react";
import { ScrollView, View } from "react-native";
import { compactEffortName, compactModelName } from "@canopy/domain/model-name";
import { advisorCopy } from "@canopy/ui/advisor";
import type { IconName } from "@canopy/ui/icons";
import { IconButton } from "../../ui/Button";
import { PickerAnchorContext, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { useColors } from "../../ui/theme";
import { advisorOn } from "../advisor/advisor";
import { AdvisorPickerSheet } from "../advisor/AdvisorPickerSheet";
import { AgentRolePickerSheet } from "../agent-roles/AgentRolePickerSheet";
import { effortLabel } from "../models/catalog";
import { EffortPickerSheet } from "../models/ModelPicker";
import { effectiveSpeed, speedLabel, SpeedPickerSheet } from "../models/SpeedPicker";
import { useEffortLabel } from "../settings/display";
import { ComposerPill } from "../threads/ComposerBox";
import { advisorSelection, canResetEffort, optionAvailability, roleLabel } from "./NewThreadAgentSheet";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

type Picker = { kind: "effort" | "role" | "speed" | "advisor" | null; anchor: PickerAnchor };

interface Control {
  kind: NonNullable<Picker["kind"]>;
  icon: IconName;
  title: string;
  label: string;
  active: boolean;
  warning?: boolean;
}

function agentControls(state: State, effortDisplay: string) {
  const { hasEffort, hasSpeed, hasRole, hasAdvisor } = optionAvailability(state);
  const controls: Control[] = [];

  if (hasEffort)
    controls.push({
      kind: "effort",
      icon: "light-bulb",
      title: compactEffortName(effortDisplay),
      label: `Reasoning effort, ${effortLabel(state.effort)}`,
      active: state.effort !== state.selected?.defaultEffort,
    });

  if (hasRole) {
    const title = roleLabel(state);
    const warning = state.role.problem || state.role.error;

    controls.push({
      kind: "role",
      icon: warning ? "exclamation-triangle" : "user",
      title,
      label: ["Agent role", title, warning].filter(Boolean).join(", "),
      warning: Boolean(warning),
      active: Boolean(state.role.value),
    });
  }

  if (hasSpeed) {
    const tier = effectiveSpeed(state.selected, state.serviceTier);
    const active = Boolean(tier && tier !== "default");
    const title = speedLabel(state.selected, state.serviceTier);

    controls.push({
      kind: "speed",
      icon: tier === "ultrafast" ? "bolt-double" : active ? "bolt" : "clock",
      title,
      label: `Speed, ${title}`,
      active,
    });
  }

  if (hasAdvisor) {
    const { effectiveAdvisor, currentAdvisorName } = advisorSelection(state);
    const active = advisorOn(effectiveAdvisor);

    controls.push({
      kind: "advisor",
      icon: "chat-bubble-left-right",
      title: active ? compactModelName(currentAdvisorName) : "Advisor off",
      label: `${advisorCopy.label}, ${currentAdvisorName}`,
      active,
    });
  }

  return controls;
}

const iconWidth = 40;
const labelSpace = 68;

/** Leave Review access outside the scroll area. Add labels as space permits, starting with effort. */
export function NewThreadAgentLane({
  state,
  onChooseModel,
}: {
  state: State;
  onChooseModel: (anchor: PickerAnchor) => void;
}) {
  const [picker, setPicker] = useState<Picker>();
  const [width, setWidth] = useState(0);
  const display = useEffortLabel();
  const controls = agentControls(state, display(state.effort));
  const disabled = state.busy || state.workspaceDraft.branchSwitch.busy || state.message.persistent.locked;
  const extra = Math.max(0, width - iconWidth * controls.length);
  const labels = Math.min(controls.length, Math.floor(extra / labelSpace));
  const labelWidth = labels ? Math.min(184, iconWidth + Math.floor(extra / labels)) : 0;

  return (
    <View style={{ flex: 1, minWidth: iconWidth }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignItems: "center", minHeight: 44 }}
      >
        {controls.map((control, index) => (
          <AgentControl
            key={control.kind}
            control={control}
            labelWidth={index < labels ? labelWidth : 0}
            disabled={disabled}
            onPick={setPicker}
          />
        ))}
      </ScrollView>
      {picker && (
        <AgentPickers
          state={state}
          picker={picker}
          disabled={disabled}
          close={() => setPicker({ ...picker, kind: null })}
          onChooseModel={() => onChooseModel(picker.anchor)}
          onChooseEffort={() => setPicker({ ...picker, kind: "effort" })}
        />
      )}
    </View>
  );
}

function AgentControl({
  control,
  labelWidth,
  disabled,
  onPick,
}: {
  control: Control;
  labelWidth: number;
  disabled: boolean;
  onPick: (picker: Picker) => void;
}) {
  const anchor = usePickerAnchor();
  const c = useColors();
  const { icon, label, title, kind, active, warning } = control;
  const onPress = () => onPick({ kind, anchor });

  if (!labelWidth)
    return (
      <IconButton
        ref={anchor}
        icon={icon}
        label={label}
        color={warning ? c.warning : active ? c.accent : c.muted}
        disabled={disabled}
        onPress={onPress}
      />
    );

  return (
    <View style={{ width: labelWidth }}>
      <ComposerPill
        triggerRef={anchor}
        icon={icon}
        title={title}
        accessibilityLabel={label}
        disabled={disabled}
        warning={warning}
        onPress={onPress}
      />
    </View>
  );
}

function AgentPickers({
  state,
  picker,
  disabled,
  close,
  onChooseModel,
  onChooseEffort,
}: {
  state: State;
  picker: Picker;
  disabled: boolean;
  close: () => void;
  onChooseModel: () => void;
  onChooseEffort: () => void;
}) {
  const { role, sections, selected, effort } = state;
  const kind = disabled ? null : picker.kind;

  return (
    <PickerAnchorContext value={picker.anchor}>
      <EffortPickerSheet
        visible={kind === "effort" && Boolean(selected?.efforts.length)}
        choice={selected}
        value={canResetEffort(state) ? effort : ""}
        defaultOption="Use model default"
        onSelect={state.setEffort}
        onClose={close}
      />
      <AgentRolePickerSheet
        visible={kind === "role"}
        role={role}
        sections={sections}
        current={selected}
        onChooseModel={onChooseModel}
        onChooseEffort={onChooseEffort}
        onClose={close}
      />
      <SpeedPickerSheet
        visible={kind === "speed"}
        choice={selected}
        value={state.serviceTier}
        configured={state.hasConfiguredSpeed}
        onSelect={state.setServiceTier}
        onClose={close}
      />
      <AdvisorPickerSheet
        visible={kind === "advisor"}
        sections={kind === "advisor" ? state.advisorSections : []}
        value={state.advisor}
        inherited={state.inheritedAdvisor}
        disabled={disabled}
        onChange={state.setAdvisor}
        onClose={close}
      />
    </PickerAnchorContext>
  );
}
