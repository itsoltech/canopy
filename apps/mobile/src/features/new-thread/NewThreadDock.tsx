import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { Provider } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import { ComposerDockSurface, ComposerEnvironment, ComposerWorkerButton } from "../composer/ComposerDockSurface";
import { ReviewAccess } from "../composer/ReviewAccess";
import { ComposerModelCapsule } from "../composer/ComposerModelCapsule";
import { DraftActions } from "../drafts/DraftActions";
import { effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { newPrompt } from "../playful/PromptDecoration";
import { startsWithShellCommand } from "../threads/sandbox";
import { VoiceButton } from "../voice/VoiceButton";
import { canChooseVoice } from "../voice/useVoiceCall";
import { emptyVoiceDraft } from "../voice/new-thread-voice";
import { ComposerBox } from "../threads/ComposerBox";
import { hasActiveAgentOverrides, hasNewThreadAgentOptions } from "./NewThreadAgentSheet";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export type NewThreadMenu = { kind: "project" | "model" | "agent" | "workspace" | null; anchor: PickerAnchor };

type PickMenu = (menu: NewThreadMenu) => void;

export function NewThreadDock({
  state,
  onPick,
  onCreate,
}: {
  state: State;
  onPick: PickMenu;
  onCreate: (voice?: boolean) => void;
}) {
  const { message } = state;
  const locked = state.busy || Boolean(message.persistent?.pendingCreate);

  return (
    <PasteTarget draft={message.files}>
      <View>
        {message.persistent ? <DraftActions draft={message.persistent} disabled={state.busy} /> : null}
        <ComposerDockSurface>
          <ComposerBox
            compact={state.busy}
            threadDock="new"
            placeholder="Describe a task"
            prompt={newPrompt(message, state.error)}
            text={message.value.text}
            onChange={message.setText}
            badges={message.badges}
            onSend={() => onCreate()}
            emptyAction={
              state.selected?.provider === Provider.CODEX && !locked && emptyVoiceDraft(message) ? (
                <VoiceButton
                  selectable={canChooseVoice(state.worker, state.selected.profileId)}
                  disabled={state.sendBlocked || message.persistent.locked || message.persistent.reconciling}
                  start={() => onCreate(true)}
                />
              ) : undefined
            }
            disabled={state.sendBlocked}
            busy={state.busy}
            readonly={Boolean(message.persistent?.pendingCreate)}
            files={message.files.ids.length}
            label="Describe a task"
            top={<AttachmentChips files={message.files.files} onRemove={message.remove} />}
            attachment={
              <AttachButton
                hitSlop={6}
                draft={message.files}
                onFindReference={message.findReference}
                disabled={locked}
              />
            }
            controls={<NewThreadToolbar state={state} onPick={onPick} />}
          />
          <NewThreadEnvironmentRow state={state} onPick={onPick} />
        </ComposerDockSurface>
      </View>
    </PasteTarget>
  );
}

function NewThreadToolbar({ state, onPick }: { state: State; onPick: PickMenu }) {
  const c = useColors();
  const { role } = state;
  const anchor = usePickerAnchor();
  const disabled = state.busy || state.workspaceDraft.branchSwitch.busy || state.message.persistent.locked;
  const showOptions = hasNewThreadAgentOptions(state);
  const activeOverrides = hasActiveAgentOverrides(state);

  return (
    <>
      <NewThreadModelButton state={state} disabled={disabled} onPick={onPick} />

      {showOptions && (
        <Pressable
          ref={anchor}
          accessibilityRole="button"
          accessibilityLabel="Open advanced options"
          accessibilityHint={
            role.problem
              ? "The agent role needs attention."
              : activeOverrides
                ? "Additional options are active."
                : undefined
          }
          accessibilityState={{ disabled }}
          disabled={disabled}
          hitSlop={6}
          onPress={() => onPick({ kind: "agent", anchor })}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            backgroundColor: pressed ? c.inset : "transparent",
          })}
        >
          <Icon
            name={role.problem ? "exclamation-triangle" : "cog-6-tooth"}
            size={16}
            color={role.problem ? c.warning : c.muted}
          />
          {!role.problem && activeOverrides && (
            <View
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: c.accent,
              }}
            />
          )}
        </Pressable>
      )}
    </>
  );
}

function NewThreadModelButton({ state, disabled, onPick }: { state: State; disabled: boolean; onPick: PickMenu }) {
  const anchor = usePickerAnchor();
  const { selected, serviceTier } = state;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  const speed = effectiveSpeed(selected, serviceTier);

  return (
    <ComposerModelCapsule
      ref={anchor}
      model={{
        name: selected?.name,
        profile: selected?.provider === Provider.ACP ? instance?.profileName : undefined,
        provider: selected?.provider,
        effort: selected?.efforts.length ? state.effort : undefined,
        permission: state.permissionMode,
        agentId: instance?.agentId,
        speed: speed && speed !== "default" ? { value: speed, label: speedLabel(selected, serviceTier) } : undefined,
      }}
      disabled={disabled}
      onPress={() => onPick({ kind: "model", anchor })}
    />
  );
}

function NewThreadEnvironmentRow({ state, onPick }: { state: State; onPick: PickMenu }) {
  const anchor = usePickerAnchor();
  const { worker, workspaceDraft } = state;
  const workerOnline = state.workerPresence.online;
  const busy = workspaceDraft.branchSwitch.busy;
  const branch = busy ? "Switching branch…" : workspaceDraft.branch;
  const worktree = workspaceDraft.choice.kind !== "checkout";

  const placement = [
    worker && `${worker.name}, ${workerOnline ? "online" : "offline"}`,
    workspaceDraft.choice.kind === "new" && "new worktree",
    workspaceDraft.choice.kind === "existing" && `worktree, ${workspaceDraft.choice.worktree.path}`,
    branch && `branch ${branch}`,
  ].filter(Boolean);

  return (
    <ComposerEnvironment compact={state.busy}>
      <ComposerWorkerButton
        ref={anchor}
        name={worker?.name ?? "Choose a computer"}
        status={worker && !workerOnline ? state.workerPresence.status : undefined}
        branch={branch}
        worktree={worktree}
        loading={workspaceDraft.loading}
        disabled={busy}
        label={["Choose computer, workspace and branch", ...placement].join(", ")}
        onPress={() => {
          workspaceDraft.refresh();
          onPick({ kind: "workspace", anchor });
        }}
      />
      <ReviewAccess
        worker={worker}
        workspace={state.workspace}
        place={workspaceDraft}
        model={state.selected}
        permission={state.permissionMode}
        shell={startsWithShellCommand(state.message.value.text)}
      />
    </ComposerEnvironment>
  );
}
