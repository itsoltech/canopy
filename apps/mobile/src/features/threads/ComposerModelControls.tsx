import { useRef } from "react";
import { PickerAnchorContext } from "../../ui/PickerPopover";
import { Provider, type ui } from "@canopy/contracts";
import { ComposerModelCapsule } from "../composer/ComposerModelCapsule";
import { ComposerAgentSheet } from "../models/ComposerAgentSheet";
import { effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { showAside, usePlayful } from "../playful/mode";
import type { useComposerSettings } from "./useComposerSettings";

type State = ReturnType<typeof useComposerSettings>;

export function ComposerControls({
  state,
  thread,
  iconOnly = false,
  sideThread = false,
}: {
  state: State;
  thread: ui.Thread | undefined;
  iconOnly?: boolean;
  sideThread?: boolean;
}) {
  const { current, effort, section, serviceTier, inheritedServiceTier } = state;

  const showProfile =
    section?.provider === Provider.ACP ||
    state.queueOnly ||
    state.sections.some((other) => other.provider === section?.provider && other.key !== section.key);

  const speed = effectiveSpeed(current, serviceTier, inheritedServiceTier);

  return (
    <ComposerModelCapsule
      ref={state.modelAnchor}
      model={{
        name: current?.name,
        profile: showProfile && current ? section?.profileName : undefined,
        provider: section?.provider ?? thread?.provider,
        agentId: section?.agentId,
        accessibilityName: current && section ? `${current.name}, ${section.title}` : undefined,
        loading: !thread || (!state.unavailable && !current && !state.sections.some((s) => s.choices.length)),
        effort: current?.efforts.length ? effort : undefined,
        permission: state.permissionMode,
        sandbox: sideThread ? undefined : thread?.sandboxProfile,
        speed:
          speed && speed !== "default"
            ? { value: speed, label: speedLabel(current, serviceTier, inheritedServiceTier) }
            : undefined,
      }}
      iconOnly={iconOnly}
      onPress={() => state.setPicker("model")}
    />
  );
}

export function ComposerPickers({
  state,
  sandbox,
  threadId,
}: {
  state: State;
  sandbox?: ui.Thread["sandboxProfile"];
  threadId?: string;
}) {
  const { picker, setPicker, section, current, serviceTier, permissionMode, update } = state;
  const mode = usePlayful();
  // The sheet stays open across picks. Wait for dismissal and check what the draft actually kept.
  const selection = useRef<{ initial: string; picked: string } | undefined>(undefined);

  return (
    <PickerAnchorContext value={state.modelAnchor}>
      <ComposerAgentSheet
        worker={state.worker}
        visible={picker === "model"}
        onClose={() => {
          setPicker(null);
          const change = selection.current;
          selection.current = undefined;

          if (threadId && change && change.initial !== change.picked && current?.key === change.picked)
            showAside(threadId, "model", mode.line("model"));
        }}
        sections={state.sections}
        choice={current}
        onModel={(choice) => {
          state.pickModel(choice);

          if (threadId && current && mode.enabled)
            selection.current = { initial: selection.current?.initial ?? current.key, picked: choice.key };
        }}
        effort={state.effort}
        canResetEffort={state.canResetEffort}
        onEffort={(effort) => update({ effort })}
        serviceTier={serviceTier}
        inheritedServiceTier={state.inheritedServiceTier}
        hasConfiguredSpeed={section?.provider !== Provider.ACP && state.hasConfiguredSpeed}
        onSpeed={(next) => update({ serviceTier: next })}
        permission={permissionMode}
        provider={state.permissionProvider}
        sandbox={sandbox}
        onPermission={(mode) => update({ permissionMode: mode })}
      />
    </PickerAnchorContext>
  );
}
