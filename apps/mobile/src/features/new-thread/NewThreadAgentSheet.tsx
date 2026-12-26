import { PickerAnchorContext, PickerPopover, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { AgentRolePickerSheet } from "../agent-roles/AgentRolePickerSheet";
import { AdvisorPickerSheet } from "../advisor/AdvisorPickerSheet";
import { ComposerAgentFooter } from "../models/ComposerAgentFooter";
import { NewThreadModelPicker } from "./NewThreadPickers";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Provider } from "@canopy/contracts";
import { compactModelName } from "@canopy/domain/model-name";
import { advisorCopy } from "@canopy/ui/advisor";
import { Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { styles, useColors, useTypography } from "../../ui/theme";
import { AdvisorEffortRow } from "../advisor/AdvisorEffortRow";
import { AdvisorReviewSwitches } from "../advisor/AdvisorReviewSwitches";
import { advisorChoice, advisorName, advisorOn } from "../advisor/advisor";
import { roleName, slugName } from "../agent-roles/roles";
import { ThreadPanelSection } from "../threads/ThreadPanelSection";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export function optionAvailability(state: State) {
  const hasAdvisor = Boolean(
    state.selected && (state.advisorSections.length || advisorOn(state.advisor ?? state.inheritedAdvisor)),
  );

  const hasRole = Boolean(state.role.roles.length || state.role.value || state.role.error);
  const hasEffort = Boolean(state.selected?.efforts.length);
  const hasSpeed = Boolean(state.selected && (state.selected.serviceTiers.length || state.hasConfiguredSpeed));

  return { hasAdvisor, hasRole, hasEffort, hasSpeed };
}

export function hasNewThreadAgentOptions(state: State) {
  return Object.values(optionAvailability(state)).some(Boolean);
}

export function hasActiveAgentOverrides(state: State) {
  return Boolean(state.role.value || advisorOn(state.advisor ?? state.inheritedAdvisor));
}

export function roleLabel({ role }: State) {
  return role.role ? roleName(role.role) : role.value ? slugName(role.value) : "No role";
}

export function canResetEffort(state: State) {
  return Boolean(state.message.persistent.choices.effort) || state.effort !== state.selected?.defaultEffort;
}

export function advisorSelection(state: State) {
  const effectiveAdvisor = state.advisor ?? state.inheritedAdvisor;
  const chosenAdvisor = advisorChoice(effectiveAdvisor, state.advisorSections);
  const currentAdvisorName = advisorName(effectiveAdvisor, chosenAdvisor) || advisorCopy.off;

  return { effectiveAdvisor, chosenAdvisor, currentAdvisorName };
}

export function NewThreadAgentSheet({
  state,
  anchor,
  visible,
  advisorDisabled,
  onClose,
}: {
  state: State;
  anchor: PickerAnchor;
  visible: boolean;
  advisorDisabled: boolean;
  onClose: () => void;
}) {
  return (
    <PickerPopover
      title="Advanced options"
      anchor={anchor}
      visible={visible && state.tipsEnabled}
      onClose={onClose}
      onDismiss={visible && !state.tipsEnabled ? onClose : undefined}
      triggerRadius={18}
    >
      <AgentExecutionSection state={state} />
      {state.selected && (
        <ComposerAgentFooter
          choice={state.selected}
          effort={state.effort}
          canResetEffort={canResetEffort(state)}
          onEffort={state.setEffort}
          serviceTier={state.serviceTier}
          hasConfiguredSpeed={state.hasConfiguredSpeed}
          onSpeed={state.setServiceTier}
          permission={state.permissionMode}
          provider={state.selected.provider}
          onPermission={state.setPermission}
        />
      )}
      <AgentAdvisorSection state={state} advisorDisabled={advisorDisabled} />
    </PickerPopover>
  );
}

function AgentExecutionSection({ state }: { state: State }) {
  const [picker, setPicker] = useState<"role" | "model">();
  const modelAnchor = usePickerAnchor();
  const roleAnchor = usePickerAnchor();
  const chooseModel = () => setPicker("model");
  const { selected, role } = state;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  const { hasRole } = optionAvailability(state);
  const profile = selected?.provider === Provider.ACP && instance?.profileName;
  const modelName = selected ? compactModelName(selected.name) : "";
  const fullName = selected && (profile ? `${profile}, ${selected.name}` : selected.name);

  if (!selected && !hasRole) return null;

  return (
    <ThreadPanelSection>
      {selected && (
        <AgentOptionRow
          label="Model"
          value={profile ? `${profile} · ${modelName}` : modelName}
          fullValue={fullName}
          icon={<ProviderIcon provider={selected.provider} agentId={instance?.agentId} size={16} />}
          ref={modelAnchor}
          onPress={chooseModel}
        />
      )}
      {hasRole && (
        <AgentOptionRow
          label="Agent role"
          value={roleLabel(state)}
          icon={<Icon name="user" />}
          hint={role.problem}
          ref={roleAnchor}
          onPress={() => setPicker("role")}
        />
      )}
      {role.problem && <Notice>{role.problem}</Notice>}
      <PickerAnchorContext value={roleAnchor}>
        <AgentRolePickerSheet
          visible={picker === "role"}
          onClose={() => setPicker(undefined)}
          role={role}
          sections={state.sections}
          current={selected}
          onChooseModel={chooseModel}
          onChooseEffort={() => setPicker(undefined)}
        />
      </PickerAnchorContext>
      <PickerAnchorContext value={selected ? modelAnchor : roleAnchor}>
        <NewThreadModelPicker state={state} visible={picker === "model"} onClose={() => setPicker(undefined)} />
      </PickerAnchorContext>
    </ThreadPanelSection>
  );
}

function AgentAdvisorSection({ state, advisorDisabled }: { state: State; advisorDisabled: boolean }) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const { effectiveAdvisor, chosenAdvisor, currentAdvisorName } = advisorSelection(state);

  if (!optionAvailability(state).hasAdvisor) return null;

  return (
    <ThreadPanelSection>
      <AgentOptionRow
        label={advisorCopy.label}
        value={compactModelName(currentAdvisorName)}
        fullValue={currentAdvisorName}
        icon={<Icon name="chat-bubble-left-right" />}
        valueIcon={advisorOn(effectiveAdvisor) && <ProviderIcon provider={effectiveAdvisor.provider} size={16} />}
        hint={advisorCopy.hint}
        disabled={advisorDisabled}
        ref={anchor}
        onPress={() => setOpen(true)}
      />
      <PickerAnchorContext value={anchor}>
        <AdvisorPickerSheet
          visible={open}
          onClose={() => setOpen(false)}
          sections={open ? state.advisorSections : []}
          value={state.advisor}
          inherited={state.inheritedAdvisor}
          disabled={advisorDisabled}
          onChange={state.setAdvisor}
        />
      </PickerAnchorContext>
      {advisorOn(effectiveAdvisor) && (
        <>
          <AdvisorEffortRow
            value={effectiveAdvisor}
            choice={chosenAdvisor}
            disabled={advisorDisabled}
            onChange={state.setAdvisor}
          />
          <AdvisorReviewSwitches value={effectiveAdvisor} disabled={advisorDisabled} onChange={state.setAdvisor} />
        </>
      )}
    </ThreadPanelSection>
  );
}

function AgentOptionRow({
  ref,
  label,
  value,
  fullValue,
  icon,
  valueIcon,
  hint,
  disabled,
  onPress,
}: {
  ref: PickerAnchor;
  label: string;
  value: string | undefined;
  fullValue?: string | undefined;
  icon: ReactNode;
  valueIcon?: ReactNode;
  hint?: string | undefined;
  disabled?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={`Choose ${label.toLowerCase()}, ${fullValue ?? value}`}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: 48,
          paddingHorizontal: 4,
          borderRadius: 8,
          backgroundColor: pressed ? c.pressed : "transparent",
        },
      ]}
    >
      <View style={{ width: 24, alignItems: "center" }}>{icon}</View>
      <Text numberOfLines={1} style={[type.chrome, { flexShrink: 1, color: c.soft }]}>
        {label}
      </Text>
      <View style={[styles.row, { flex: 1, minWidth: 0, justifyContent: "flex-end", gap: 4 }]}>
        {valueIcon}
        <Text numberOfLines={1} style={[type.chrome, { flexShrink: 1, color: disabled ? c.muted : c.text }]}>
          {value}
        </Text>
      </View>
      <Icon name="chevron-right" size={14} color={c.faint} />
    </Pressable>
  );
}
