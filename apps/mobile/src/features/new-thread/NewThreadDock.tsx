import { Pressable, View } from "react-native";
import { Provider } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import {
  ComposerDockSurface,
  ComposerEnvironment,
  ComposerPermissionCapsule,
  ComposerWorkerButton,
} from "../composer/ComposerDockSurface";
import { ComposerModelCapsule } from "../composer/ComposerModelCapsule";
import { DraftActions } from "../drafts/DraftActions";
import { ComposerEffortPicker } from "../models/ComposerEffortPicker";
import { effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { ComposerBox } from "../threads/ComposerBox";
import { hasActiveAgentOverrides, hasNewThreadAgentOptions } from "./NewThreadAgentSheet";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export type NewThreadSheetKind =
  | "project"
  | "workspace-project"
  | "branch"
  | "worker"
  | "workspace"
  | "role"
  | "model"
  | "agent-model"
  | "role-effort"
  | "effort"
  | "speed"
  | "advisor"
  | "agent"
  | "permission";

export function NewThreadDock({
  state,
  picker,
  onPick,
  onCreate,
}: {
  state: State;
  picker: NewThreadSheetKind | null;
  onPick: (next: NewThreadSheetKind | null) => void;
  onCreate: () => void;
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
            singleLine
            placeholder="Describe a task"
            text={message.value.text}
            onChange={message.setText}
            badges={message.badges}
            onSend={onCreate}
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
            controls={<NewThreadToolbar state={state} picker={picker} onPick={onPick} />}
          />
          <NewThreadEnvironmentRow state={state} onPick={onPick} />
        </ComposerDockSurface>
      </View>
    </PasteTarget>
  );
}

function NewThreadToolbar({
  state,
  picker,
  onPick,
}: {
  state: State;
  picker: NewThreadSheetKind | null;
  onPick: (next: NewThreadSheetKind | null) => void;
}) {
  const c = useColors();
  const { selected, effort, role } = state;
  const waitingForBranch = state.workspaceDraft.branchSwitch.busy;
  const showOptions = hasNewThreadAgentOptions(state);
  const activeOverrides = hasActiveAgentOverrides(state);

  return (
    <>
      <NewThreadModelButton state={state} disabled={waitingForBranch} onPress={() => onPick("model")} />

      {selected?.efforts.length ? (
        <View style={{ flexShrink: 1, maxWidth: "36%" }}>
          <ComposerEffortPicker
            choice={selected}
            value={effort}
            hasOverride={Boolean(state.message.persistent?.choices.effort)}
            open={picker === "effort"}
            disabled={waitingForBranch}
            onOpenChange={(open) => onPick(open ? "effort" : null)}
            onModel={() => onPick("model")}
            onSelect={state.setEffort}
          />
        </View>
      ) : null}

      {showOptions && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open agent options"
          accessibilityHint={
            role.problem
              ? "The agent role needs attention."
              : activeOverrides
                ? "Additional options are active."
                : undefined
          }
          accessibilityState={{ disabled: waitingForBranch }}
          disabled={waitingForBranch}
          hitSlop={6}
          onPress={() => onPick("agent")}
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

function NewThreadModelButton({ state, disabled, onPress }: { state: State; disabled: boolean; onPress: () => void }) {
  const { selected, serviceTier } = state;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  const speed = effectiveSpeed(selected, serviceTier);

  return (
    <ComposerModelCapsule
      model={{
        name: selected?.name,
        profile: selected?.provider === Provider.ACP ? instance?.profileName : undefined,
        provider: selected?.provider,
        agentId: instance?.agentId,
        speed: speed && speed !== "default" ? { value: speed, label: speedLabel(selected, serviceTier) } : undefined,
      }}
      disabled={disabled}
      onPress={onPress}
    />
  );
}

function NewThreadEnvironmentRow({ state, onPick }: { state: State; onPick: (next: NewThreadSheetKind) => void }) {
  const { worker, workspaceDraft, permissionMode } = state;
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
        name={worker?.name ?? "Choose a worker"}
        status={worker && !workerOnline ? state.workerPresence.status : undefined}
        branch={branch}
        worktree={worktree}
        loading={workspaceDraft.loading}
        disabled={busy}
        label={["Choose workspace and branch", ...placement].join(", ")}
        onPress={() => {
          workspaceDraft.refresh();
          onPick("workspace");
        }}
      />
      <ComposerPermissionCapsule
        mode={permissionMode}
        provider={state.selected?.provider}
        disabled={busy}
        onPress={() => onPick("permission")}
      />
    </ComposerEnvironment>
  );
}
