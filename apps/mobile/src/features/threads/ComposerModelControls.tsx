import { Provider, type ui } from "@canopy/contracts";
import { ComposerModelBar } from "./ComposerModelBar";
import { EffortPickerSheet, ModelPickerSheet } from "../models/ModelPicker";
import { SpeedPickerSheet, effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { PermissionPickerSheet } from "./permissions";
import type { useComposerSettings } from "./useComposerSettings";

export function ComposerControls({
  state,
  thread,
}: {
  state: ReturnType<typeof useComposerSettings>;
  thread: ui.Thread | undefined;
}) {
  const { setPicker, current, effort, serviceTier } = state;
  const section = state.section;

  const showProfile =
    section?.provider === Provider.ACP ||
    state.queueOnly ||
    state.sections.some((other) => other.provider === section?.provider && other.key !== section.key);

  return (
    <ComposerModelBar
      model={{
        name: current?.name || "Choose model",
        profile: showProfile && current ? section?.profileName : undefined,
        provider: thread && (section?.provider ?? thread.provider),
        agentId: section?.agentId,
        accessibilityLabel: current && section ? `${current.name}, ${section.title}` : undefined,
        loading: !thread || (!state.unavailable && !current && !state.sections.some((s) => s.choices.length)),
      }}
      effort={
        (!current && !state.unavailable) || current?.efforts.length ? { value: effort, loading: !current } : undefined
      }
      speed={
        current?.serviceTiers.length || (section?.provider !== Provider.ACP && state.hasConfiguredSpeed)
          ? {
              value: effectiveSpeed(current, serviceTier, state.inheritedServiceTier),
              label: speedLabel(current, serviceTier, state.inheritedServiceTier),
            }
          : undefined
      }
      onPick={setPicker}
    />
  );
}

export function ComposerPickers({
  state,
  allowPermission = true,
}: {
  state: ReturnType<typeof useComposerSettings>;
  allowPermission?: boolean;
}) {
  const { picker, setPicker, section, current, effort, serviceTier, permissionMode, update } = state;
  const close = () => setPicker(null);

  return (
    <>
      <ModelPickerSheet
        visible={picker === "model"}
        onClose={close}
        sections={state.sections}
        showProfile={state.sections.length > 1}
        value={current?.key}
        onSelect={state.pickModel}
      />
      <EffortPickerSheet
        visible={picker === "effort"}
        onClose={close}
        choice={current}
        value={effort}
        onSelect={(next) => update({ effort: next })}
      />
      <SpeedPickerSheet
        visible={picker === "speed"}
        onClose={close}
        choice={current}
        value={serviceTier}
        configured={state.hasConfiguredSpeed}
        onSelect={(next) => update({ serviceTier: next })}
      />
      <PermissionPickerSheet
        provider={section?.provider}
        visible={allowPermission && picker === "permission"}
        onClose={close}
        value={permissionMode}
        onSelect={(mode) => {
          if (allowPermission) update({ permissionMode: mode });
        }}
      />
    </>
  );
}
