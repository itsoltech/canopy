import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { AdvisorPickerSheet } from "../advisor/AdvisorPickerSheet";
import { AgentRolePickerSheet } from "../agent-roles/AgentRolePickerSheet";
import { useProjectDetails } from "../computers/project-details";
import { EffortPickerSheet, ModelPickerSheet } from "../models/ModelPicker";
import { SpeedPickerSheet } from "../models/SpeedPicker";
import { PermissionPickerSheet } from "../threads/permissions";
import { NewThreadAgentSheet } from "./NewThreadAgentSheet";
import { NewThreadWorkspaceSheet } from "./NewThreadWorkspaceSheet";
import { WorkerPickerSheet } from "./WorkerPickerSheet";
import { CheckoutBranchPicker, useCheckoutBranches } from "./WorkspaceBranchPill";
import type { NewThreadSheetKind } from "./NewThreadDock";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export function NewThreadSheets({
  state,
  picker,
  open,
  close,
  advisorDisabled,
}: {
  state: State;
  picker: NewThreadSheetKind | null;
  open: (next: NewThreadSheetKind) => void;
  close: () => void;
  advisorDisabled: boolean;
}) {
  const { workers, project, workspace, worker, sections, selected, serviceTier, permissionMode } = state;
  const projectPicker = picker === "project" || picker === "workspace-project";
  const modelPicker = picker === "model" || picker === "agent-model";
  const showingWorkspace = picker === "workspace";
  const branches = useCheckoutBranches(state.workspaceDraft, showingWorkspace, () => open("branch"));
  const returnToWorkspace = () => open("workspace");
  const returnToAgent = () => open("agent");

  return (
    <>
      <ProjectPicker
        state={state}
        visible={projectPicker}
        onClose={picker === "workspace-project" ? returnToWorkspace : close}
      />
      <WorkerPickerSheet
        visible={picker === "worker"}
        onClose={returnToWorkspace}
        project={project}
        workers={picker === "worker" ? workers : []}
        value={workspace?.id}
        onSelect={state.pickWorkspace}
      />
      <NewThreadWorkspaceSheet
        visible={showingWorkspace}
        onClose={close}
        project={project}
        worker={worker}
        workerOnline={state.workerPresence.online}
        draft={state.workspaceDraft}
        onOpenProject={() => open("workspace-project")}
        onOpenWorker={() => open("worker")}
        branchLoading={branches.loading}
        onOpenBranches={branches.load}
      />
      <CheckoutBranchPicker
        visible={picker === "branch"}
        branches={branches}
        onClose={close}
        onCancel={returnToWorkspace}
      />
      <AgentRolePickerSheet
        visible={picker === "role"}
        onClose={returnToAgent}
        role={state.role}
        sections={sections}
        current={selected}
        onChooseModel={() => open("agent-model")}
        onChooseEffort={() => open("role-effort")}
      />
      <ModelPickerSheet
        preferFavorites
        visible={modelPicker}
        onClose={picker === "agent-model" ? returnToAgent : close}
        sections={modelPicker ? sections : []}
        value={selected?.key}
        onSelect={(choice) => state.pickModel(choice.key)}
      />
      <EffortPickerSheet
        visible={picker === "role-effort"}
        onClose={returnToAgent}
        choice={selected}
        value={state.effort}
        onSelect={state.setEffort}
      />
      <SpeedPickerSheet
        visible={picker === "speed"}
        onClose={returnToAgent}
        choice={selected}
        value={serviceTier}
        configured={state.hasConfiguredSpeed}
        onSelect={state.setServiceTier}
      />
      <AdvisorPickerSheet
        visible={picker === "advisor"}
        onClose={returnToAgent}
        sections={picker === "advisor" ? state.advisorSections : []}
        value={state.advisor}
        inherited={state.inheritedAdvisor}
        disabled={advisorDisabled}
        onChange={state.setAdvisor}
      />
      <NewThreadAgentSheet
        state={state}
        visible={picker === "agent"}
        advisorDisabled={advisorDisabled}
        onClose={close}
        onChooseModel={() => open("agent-model")}
        onOpenRole={() => open("role")}
        onOpenSpeed={() => open("speed")}
        onOpenAdvisor={() => open("advisor")}
      />
      <PermissionPickerSheet
        provider={selected?.provider}
        visible={picker === "permission"}
        onClose={close}
        value={permissionMode}
        onSelect={state.setPermission}
      />
    </>
  );
}

function ProjectPicker({ state, visible, onClose }: { state: State; visible: boolean; onClose: () => void }) {
  const { projects, project } = state;
  const details = useProjectDetails();

  const options = visible
    ? projects.map((choice) => {
        const away = state.projectAway(choice);

        return {
          value: choice.id,
          label: choice.name,
          leading: <ProjectMark project={choice} />,
          badge: away ? "Offline" : choice.workspaces.length ? undefined : "Not on a worker",
          description: [away, details.detail(choice)].filter(Boolean).join(" · "),
          keywords: choice.aliases.join(" "),
          disabled: Boolean(away),
        };
      })
    : [];

  return (
    <PickerSheet
      title="Project"
      visible={visible}
      onClose={onClose}
      search={projects.length > 6 ? "Search projects" : undefined}
      value={project?.id}
      onSelect={state.pickProject}
      note={projects.length ? undefined : "Add a project in Settings → Projects."}
      sections={[{ options }]}
    />
  );
}
