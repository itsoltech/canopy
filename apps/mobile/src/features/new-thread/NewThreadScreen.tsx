import { Provider } from "@canopy/contracts";
import { useState } from "react";
import { Text, View } from "react-native";
import { Redirect } from "expo-router";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { useSession } from "../../state/session";
import { Notice, ScreenHeader } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { ComposerModelBar } from "../threads/ComposerModelBar";
import { styles, useColors } from "../../ui/theme";
import { ComposerBox, ComposerPill } from "../threads/ComposerBox";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { DropZone, PasteTarget } from "../attachments/FileIntake";
import { ModelPickerSheet } from "../models/ModelPicker";
import { SpeedPickerSheet, effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { AdvisorPickerSheet } from "../advisor/AdvisorPickerSheet";
import { advisorChoice, advisorName, advisorOn } from "../advisor/advisor";
import { advisorCopy } from "@canopy/ui/advisor";
import { permissionLabel, permissionLook, PermissionPickerSheet } from "../threads/permissions";
import { useNewThread } from "./useNewThread";
import { WorkerPickerSheet } from "./WorkerPickerSheet";
import { WorkspacePills } from "./WorkspacePickers";
import { FailureDetails } from "./FailureDetails";
import { MentionSuggestions } from "../composer/MentionSuggestions";
import { ComposerViewport } from "../composer/ComposerViewport";
import { SkeletonScope } from "../../ui/Skeleton";
import { useProjectDetails } from "../computers/project-details";
import { DraftActions } from "../drafts/DraftActions";
import { DraftMoveNotice } from "../drafts/DraftMoveNotice";
import { PendingDraft } from "../drafts/PendingDraft";
import { AgentRolePickerSheet } from "../agent-roles/AgentRolePickerSheet";
import { useAgentRolePill } from "../agent-roles/AgentRolePill";

type State = ReturnType<typeof useNewThread>;

type Picker = "project" | "worker" | "role" | "model" | "effort" | "speed" | "advisor" | "permission";

/** One screen: the message box with model, effort and files; under it project, worker and permissions. */
export function NewThreadScreen() {
  const c = useColors();
  const { session } = useSession();
  const state = useNewThread();
  const [picker, setPicker] = useState<Picker | null>(null);
  const { project, worker, permissionMode, message, blocker, error } = state;
  const look = permissionLook(permissionMode);
  const advisorDisabled = state.busy || !message.persistent || Boolean(message.persistent.pendingCreate);

  if (!session) return <Redirect href="/pair" />;

  return (
    <ScreenFrame header={<ScreenHeader title="New thread" subtitle={project?.name} />}>
      <KeyboardViewport>
        <DropZone draft={message.files} disabled={state.busy}>
          <ScreenScroll
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
          >
            <Text style={[styles.title, { color: c.text, textAlign: "center", marginBottom: 16 }]}>
              What should we work on?
            </Text>
            <SkeletonScope loading={state.initialLoading}>
              <PasteTarget draft={message.files}>
                <ComposerViewport>
                  <View>
                    <MentionSuggestions
                      scope={state.mentionScope}
                      trigger={message.trigger}
                      roles={state.role.scope}
                      onPick={(option) => message.pickMention(option.mention)}
                    />
                    <ComposerBox
                      drafts={message.persistent && <DraftActions draft={message.persistent} disabled={state.busy} />}
                      text={message.value.text}
                      onChange={message.setText}
                      badges={message.badges}
                      triggers
                      roleHints={Boolean(state.role.scope)}
                      onSend={() => void state.create()}
                      disabled={state.sendBlocked}
                      busy={state.busy}
                      readonly={Boolean(message.persistent?.pendingCreate)}
                      files={message.files.ids.length}
                      label="Task for the agent"
                      top={<AttachmentChips files={message.files.files} onRemove={message.remove} />}
                      attachment={
                        <AttachButton
                          draft={message.files}
                          onFindReference={message.findReference}
                          disabled={state.busy || Boolean(message.persistent?.pendingCreate)}
                        />
                      }
                      controls={
                        <NewThreadControls
                          state={state}
                          picker={picker}
                          setPicker={setPicker}
                          advisorDisabled={advisorDisabled}
                        />
                      }
                    />
                  </View>
                </ComposerViewport>
              </PasteTarget>
              <View style={[styles.row, { paddingHorizontal: 6, flexWrap: "wrap", gap: 0 }]}>
                <ComposerPill
                  icon="folder-open"
                  leading={project ? <ProjectMark project={project} /> : undefined}
                  title={project?.name ?? "Choose a project"}
                  disabled={state.workspaceDraft.branchSwitch.busy}
                  onPress={() => setPicker("project")}
                />
                <ComposerPill
                  icon="computer-desktop"
                  title={worker?.name ?? "Choose a worker"}
                  warning={!state.workerPresence.online}
                  disabled={state.workspaceDraft.branchSwitch.busy}
                  onPress={() => setPicker("worker")}
                />
                <View style={{ marginLeft: "auto", maxWidth: "100%" }}>
                  <ComposerPill
                    icon={look.icon}
                    title={permissionLabel(permissionMode)}
                    warning={look.tone === "warning"}
                    danger={look.tone === "danger"}
                    onPress={() => setPicker("permission")}
                  />
                </View>
              </View>
              <WorkspacePills draft={state.workspaceDraft} />
              {message.persistent && (
                <>
                  <PendingDraft draft={message.persistent} />
                  <DraftMoveNotice draft={message.persistent} />
                </>
              )}
            </SkeletonScope>
            <WorkspaceBranchFeedback feedback={state.workspaceDraft.branchSwitch.feedback} />
            {!state.initialLoading && blocker && blocker !== message.files.blocker ? <Notice>{blocker}</Notice> : null}
            {!state.sendBlocked && state.role.problem ? <Notice>{state.role.problem}</Notice> : null}
            {error ? <Notice error>{error}</Notice> : null}
          </ScreenScroll>
        </DropZone>
      </KeyboardViewport>
      <NewThreadPickers
        state={state}
        picker={picker}
        open={setPicker}
        close={() => setPicker(null)}
        advisorDisabled={advisorDisabled}
      />
    </ScreenFrame>
  );
}

function WorkspaceBranchFeedback({ feedback }: { feedback: State["workspaceDraft"]["branchSwitch"]["feedback"] }) {
  if (!feedback) return null;

  return (
    <View>
      <Notice error={feedback.error}>{feedback.message}</Notice>
      {feedback.detail ? <FailureDetails detail={feedback.detail} /> : null}
    </View>
  );
}

function NewThreadPickers({
  state,
  picker,
  open,
  close,
  advisorDisabled,
}: {
  state: State;
  picker: Picker | null;
  open: (picker: Picker) => void;
  close: () => void;
  advisorDisabled: boolean;
}) {
  const { projects, workers, project, workspace, sections, selected, serviceTier, permissionMode } = state;
  const details = useProjectDetails();

  return (
    <>
      <PickerSheet
        title="Project"
        visible={picker === "project"}
        onClose={close}
        search={projects.length > 6 ? "Search projects" : undefined}
        value={project?.id}
        onSelect={state.pickProject}
        sections={[
          {
            options: projects.map((p) => ({
              value: p.id,
              label: p.name,
              leading: <ProjectMark project={p} />,
              badge: state.projectAway(p) ? "Offline" : p.workspaces.length ? undefined : "Not on a worker",
              description: [state.projectAway(p), details.detail(p)].filter(Boolean).join(" · "),
              keywords: p.aliases.join(" "),
              disabled: Boolean(state.projectAway(p)),
            })),
          },
        ]}
      />
      <WorkerPickerSheet
        visible={picker === "worker"}
        onClose={close}
        project={project}
        workers={workers}
        value={workspace?.id}
        onSelect={state.pickWorkspace}
      />
      <AgentRolePickerSheet
        visible={picker === "role"}
        onClose={close}
        role={state.role}
        sections={sections}
        current={selected}
        onChooseModel={() => open("model")}
        onChooseEffort={() => open("effort")}
      />
      <ModelPickerSheet
        preferFavorites
        visible={picker === "model"}
        onClose={close}
        sections={sections}
        value={selected?.key}
        onSelect={(choice) => state.pickModel(choice.key)}
      />
      <SpeedPickerSheet
        visible={picker === "speed"}
        onClose={close}
        choice={selected}
        value={serviceTier}
        configured={state.hasConfiguredSpeed}
        onSelect={state.setServiceTier}
      />
      <AdvisorPickerSheet
        visible={picker === "advisor"}
        onClose={close}
        sections={state.advisorSections}
        value={state.advisor}
        inherited={state.inheritedAdvisor}
        disabled={advisorDisabled}
        onChange={state.setAdvisor}
      />
      <PermissionPickerSheet
        provider={state.selected?.provider}
        visible={picker === "permission"}
        onClose={close}
        value={permissionMode}
        onSelect={state.setPermission}
      />
    </>
  );
}

function NewThreadControls({
  state,
  picker,
  setPicker,
  advisorDisabled,
}: {
  state: State;
  picker: Picker | null;
  setPicker: (picker: Picker | null) => void;
  advisorDisabled: boolean;
}) {
  const { selected, effort, serviceTier } = state;
  const acp = selected?.provider === Provider.ACP;

  const instance =
    selected &&
    state.sections.find(
      (section) => section.provider === selected.provider && section.profileId === selected.profileId,
    );

  const advisor = state.advisor ?? state.inheritedAdvisor;
  const advisorLabel = advisorName(advisor, advisorChoice(advisor, state.advisorSections));
  const rolePill = useAgentRolePill(state.role, () => setPicker("role"));

  return (
    <ComposerModelBar
      model={
        selected && {
          name: selected.name,
          profile: acp ? instance?.profileName : undefined,
          provider: selected.provider,
          agentId: instance?.agentId,
        }
      }
      effort={
        selected?.efforts.length
          ? {
              choice: selected,
              value: effort,
              hasOverride: Boolean(state.message.persistent?.choices.effort),
              open: picker === "effort",
              onOpenChange: (open) => setPicker(open ? "effort" : null),
              onSelect: state.setEffort,
            }
          : undefined
      }
      speed={
        selected?.serviceTiers.length || (!acp && state.hasConfiguredSpeed)
          ? {
              value: effectiveSpeed(selected, serviceTier),
              label: speedLabel(selected, serviceTier),
            }
          : undefined
      }
      advisor={
        selected && (state.advisorSections.length > 0 || advisorOn(advisor))
          ? {
              title: advisorOn(advisor) ? advisorLabel : advisorCopy.label,
              accessibilityLabel: `${advisorCopy.label}: ${advisorLabel || advisorCopy.off}`,
              disabled: advisorDisabled,
              onPress: () => setPicker("advisor"),
            }
          : undefined
      }
      role={rolePill}
      onPick={setPicker}
    />
  );
}
