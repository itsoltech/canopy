import { Provider, type ui } from "@canopy/contracts";
import { ComposerPill } from "./ComposerBox";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { useEffortLabel } from "../settings/display";
import { EffortPickerSheet, ModelPickerSheet } from "../models/ModelPicker";
import { SpeedIcon, SpeedPickerSheet, effectiveSpeed, speedLabel } from "../models/SpeedPicker";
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
  const effortLabel = useEffortLabel();
  const section = state.section;

  const showProfile =
    section?.provider === Provider.ACP ||
    state.queueOnly ||
    state.sections.some((other) => other.provider === section?.provider && other.key !== section.key);

  return (
    <>
      <ComposerPill
        icon="cpu-chip"
        leading={
          thread ? (
            <ProviderIcon provider={section?.provider ?? thread.provider} agentId={section?.agentId} />
          ) : undefined
        }
        title={
          showProfile && section && current
            ? `${section.profileName} · ${current.name}`
            : current?.name || "Choose model"
        }
        accessibilityLabel={current && section ? `${current.name}, ${section.title}` : "Choose model"}
        loadingWidth={128}
        loading={
          !thread || (!state.unavailable && !current && !state.sections.some((section) => section.choices.length))
        }
        onPress={() => setPicker("model")}
      />
      {(!current && !state.unavailable) || current?.efforts.length ? (
        <ComposerPill
          icon="light-bulb"
          title={effortLabel(effort)}
          loadingWidth={72}
          loading={!current}
          onPress={() => setPicker("effort")}
        />
      ) : null}
      {current?.serviceTiers.length || (section?.provider !== Provider.ACP && state.hasConfiguredSpeed) ? (
        <ComposerPill
          icon="bolt"
          leading={<SpeedIcon value={effectiveSpeed(current, serviceTier, state.inheritedServiceTier)} />}
          title={speedLabel(current, serviceTier, state.inheritedServiceTier)}
          accessibilityLabel={`Speed: ${speedLabel(current, serviceTier, state.inheritedServiceTier)}`}
          onPress={() => setPicker("speed")}
        />
      ) : null}
    </>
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
