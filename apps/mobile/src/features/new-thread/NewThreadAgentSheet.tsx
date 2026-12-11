import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Provider } from "@canopy/contracts";
import { compactModelName } from "@canopy/domain/model-name";
import { advisorCopy } from "@canopy/ui/advisor";
import { Notice, Sheet } from "../../ui/components";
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

function optionAvailability(state: State) {
  const hasAdvisor = Boolean(
    state.selected && (state.advisorSections.length || advisorOn(state.advisor ?? state.inheritedAdvisor)),
  );

  const hasRole = Boolean(state.role.roles.length || state.role.value || state.role.error);

  return { hasAdvisor, hasRole };
}

export function hasNewThreadAgentOptions(state: State) {
  const { hasAdvisor, hasRole } = optionAvailability(state);

  return hasAdvisor || hasRole;
}

export function hasActiveAgentOverrides(state: State) {
  return Boolean(state.role.value || advisorOn(state.advisor ?? state.inheritedAdvisor));
}

export function NewThreadAgentSheet({
  state,
  visible,
  advisorDisabled,
  onClose,
  onChooseModel,
  onOpenRole,
  onOpenAdvisor,
}: {
  state: State;
  visible: boolean;
  advisorDisabled: boolean;
  onClose: () => void;
  onChooseModel: () => void;
  onOpenRole: () => void;
  onOpenAdvisor: () => void;
}) {
  return (
    <Sheet title="Agent options" visible={visible} onClose={onClose} snap compact>
      {visible && (
        <>
          <AgentExecutionSection {...{ state, onOpenRole, onChooseModel }} />
          <AgentAdvisorSection {...{ state, advisorDisabled, onOpenAdvisor }} />
        </>
      )}
    </Sheet>
  );
}

function AgentExecutionSection({
  state,
  onOpenRole,
  onChooseModel,
}: {
  state: State;
  onOpenRole: () => void;
  onChooseModel: () => void;
}) {
  const { selected, role } = state;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  const { hasRole } = optionAvailability(state);
  const roleLabel = role.role ? roleName(role.role) : role.value ? slugName(role.value) : "No role";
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
          onPress={onChooseModel}
        />
      )}
      {hasRole && (
        <AgentOptionRow
          label="Agent role"
          value={roleLabel}
          icon={<Icon name="user" />}
          hint={role.problem}
          onPress={onOpenRole}
        />
      )}
      {role.problem && <Notice>{role.problem}</Notice>}
    </ThreadPanelSection>
  );
}

function AgentAdvisorSection({
  state,
  advisorDisabled,
  onOpenAdvisor,
}: {
  state: State;
  advisorDisabled: boolean;
  onOpenAdvisor: () => void;
}) {
  const effectiveAdvisor = state.advisor ?? state.inheritedAdvisor;
  const chosenAdvisor = advisorChoice(effectiveAdvisor, state.advisorSections);
  const currentAdvisorName = advisorName(effectiveAdvisor, chosenAdvisor) || advisorCopy.off;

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
        onPress={onOpenAdvisor}
      />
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
  label,
  value,
  fullValue,
  icon,
  valueIcon,
  hint,
  disabled,
  onPress,
}: {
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
