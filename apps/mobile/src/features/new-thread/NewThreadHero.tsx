import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { Pressable, Text, View } from "react-native";
import { compactModelName } from "@canopy/domain/model-name";
import { advisorCopy } from "@canopy/ui/advisor";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import { advisorChoice, advisorName, advisorOn } from "../advisor/advisor";
import { roleName, slugName } from "../agent-roles/roles";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export function NewThreadHero({
  state,
  writing,
  hidden,
  onOpenAgentOptions,
  agentOptionsDisabled,
}: {
  state: State;
  writing: SharedValue<number>;
  hidden: boolean;
  onOpenAgentOptions: (anchor: PickerAnchor) => void;
  agentOptionsDisabled: boolean;
}) {
  const effectiveAdvisor = state.advisor ?? state.inheritedAdvisor;
  const advisorLabel = advisorName(effectiveAdvisor, advisorChoice(effectiveAdvisor, state.advisorSections));
  const showAdvisor = Boolean(state.selected && advisorOn(effectiveAdvisor) && advisorLabel);
  const showRole = Boolean(state.role.value || state.role.role);
  const roleLabel = state.role.role ? roleName(state.role.role) : slugName(state.role.value);

  const fade = useAnimatedStyle(() => ({ opacity: 1 - writing.get() }));

  if (!state.tipsEnabled) return null;

  return (
    <Animated.View
      pointerEvents={hidden ? "none" : "auto"}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      style={fade}
    >
      {(showAdvisor || showRole) && (
        <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
          {showRole && (
            <SummaryTag
              icon="user"
              warning={Boolean(state.role.problem)}
              label={`Agent role · ${roleLabel}`}
              accessibilityLabel={`Agent role, ${roleLabel}${state.role.problem ? ", needs attention" : ""}`}
              disabled={agentOptionsDisabled}
              onPress={onOpenAgentOptions}
            />
          )}
          {showAdvisor && (
            <SummaryTag
              icon="chat-bubble-left-right"
              label={`${advisorCopy.label} · ${compactModelName(advisorLabel)}`}
              accessibilityLabel={`${advisorCopy.label}, ${advisorLabel}`}
              disabled={agentOptionsDisabled}
              onPress={onOpenAgentOptions}
            />
          )}
        </View>
      )}
    </Animated.View>
  );
}

function SummaryTag({
  icon,
  label,
  accessibilityLabel,
  warning = false,
  disabled,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  accessibilityLabel: string;
  warning?: boolean;
  disabled: boolean;
  onPress: (anchor: PickerAnchor) => void;
}) {
  const anchor = usePickerAnchor();
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Opens advanced options."
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: 8, bottom: 8 }}
      ref={anchor}
      onPress={() => onPress(anchor)}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: 32,
          maxWidth: "100%",
          paddingLeft: 9,
          paddingRight: 7,
          gap: 5,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: c.ring,
          backgroundColor: pressed ? c.inset : c.well,
        },
      ]}
    >
      <Icon name={warning ? "exclamation-triangle" : icon} size={14} color={warning ? c.warning : c.muted} />
      <Text numberOfLines={1} style={[styles.meta, { color: warning ? c.warning : c.soft, flexShrink: 1 }]}>
        {label}
      </Text>
      <Icon name="chevron-right" size={12} color={c.faint} />
    </Pressable>
  );
}
