import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import type { ReactNode } from "react";
import { View } from "react-native";
import { Button } from "../../ui/components";
import { Provider } from "@canopy/contracts";
import { ReviewAccess } from "../composer/ReviewAccess";
import { styles } from "../../ui/theme";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import { ComposerDockSurface, ComposerEnvironment, ComposerWorkerButton } from "../composer/ComposerDockSurface";
import { ComposerModelCapsule } from "../composer/ComposerModelCapsule";
import { DraftActions } from "../drafts/DraftActions";
import { permissionLook, permissionLabel } from "../threads/permissions";
import { startsWithShellCommand } from "../threads/sandbox";
import { newPrompt } from "../playful/PromptDecoration";
import { VoiceButton } from "../voice/VoiceButton";
import { canChooseVoice } from "../voice/useVoiceCall";
import { emptyVoiceDraft } from "../voice/new-thread-voice";
import { ComposerBox, ComposerPill } from "../threads/ComposerBox";
import { NewThreadAgentLane } from "./NewThreadAgentLane";
import { hasActiveAgentOverrides, hasNewThreadAgentOptions } from "./NewThreadAgentSheet";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export type NewThreadMenu = {
  kind: "project" | "model" | "agent" | "workspace" | "permission" | null;
  anchor: PickerAnchor;
};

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
            newThread
            compact={state.busy}
            singleLine
            placeholder="Describe a task"
            prompt={newPrompt(message, state.error)}
            text={message.value.text}
            onChange={message.setText}
            badges={message.badges}
            onSend={() => onCreate()}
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
            controls={
              <NewThreadModelButton
                state={state}
                disabled={locked || state.workspaceDraft.branchSwitch.busy}
                onPick={onPick}
              />
            }
          />
          <NewThreadEnvironmentRow
            state={state}
            onPick={onPick}
            voice={
              state.selected?.provider === Provider.CODEX && !locked && emptyVoiceDraft(message) ? (
                <VoiceButton
                  selectable={canChooseVoice(state.worker, state.selected.profileId)}
                  disabled={state.sendBlocked || message.persistent.locked || message.persistent.reconciling}
                  start={() => onCreate(true)}
                />
              ) : undefined
            }
          />
        </ComposerDockSurface>
      </View>
    </PasteTarget>
  );
}

function NewThreadModelButton({ state, disabled, onPick }: { state: State; disabled: boolean; onPick: PickMenu }) {
  const anchor = usePickerAnchor();
  const { selected } = state;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  return (
    <ComposerModelCapsule
      ref={anchor}
      model={{
        name: selected?.name,
        profile: selected?.provider === Provider.ACP ? instance?.profileName : undefined,
        provider: selected?.provider,
        agentId: instance?.agentId,
      }}
      disabled={disabled}
      onPress={() => onPick({ kind: "model", anchor })}
    />
  );
}

function NewThreadEnvironmentRow({ state, onPick, voice }: { state: State; onPick: PickMenu; voice: ReactNode }) {
  const anchor = usePickerAnchor();
  const { worker, workspaceDraft } = state;
  const permission = usePickerAnchor();
  const options = usePickerAnchor();
  const look = permissionLook(state.permissionMode, state.selected?.provider);
  const title = permissionLabel(state.permissionMode);
  const active = hasActiveAgentOverrides(state);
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
    <>
      <ComposerEnvironment compact={state.busy} keepWhileWriting>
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
        {voice}
        <ComposerPill
          icon={look.icon}
          title={title}
          accessibilityLabel={"Permissions, " + title}
          warning={look.tone === "warning"}
          danger={look.tone === "danger"}
          disabled={busy || state.message.persistent.locked}
          triggerRef={permission}
          onPress={() => onPick({ kind: "permission", anchor: permission })}
        />
      </ComposerEnvironment>
      <ComposerEnvironment compact={state.busy} keepWhileWriting>
        <View
          style={[styles.row, { flex: 1, minHeight: 44, flexWrap: "wrap", justifyContent: "space-between", gap: 0 }]}
        >
          {hasNewThreadAgentOptions(state) &&
            (state.tipsEnabled ? (
              <Button
                title="Advanced options"
                size="sm"
                variant="text"
                ref={options}
                disabled={busy}
                icon={state.role.problem ? "exclamation-triangle" : active ? "cog-6-tooth" : undefined}
                hint={state.role.problem || (active ? "Additional options are active." : undefined)}
                onPress={() => onPick({ kind: "agent", anchor: options })}
              />
            ) : (
              <NewThreadAgentLane state={state} onChooseModel={(anchor) => onPick({ kind: "model", anchor })} />
            ))}
          <ReviewAccess
            worker={worker}
            workspace={state.workspace}
            place={workspaceDraft}
            model={state.selected}
            permission={state.permissionMode}
            shell={startsWithShellCommand(state.message.value.text)}
          />
        </View>
      </ComposerEnvironment>
    </>
  );
}
