import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { useProjectDetails } from "../computers/project-details";
import { ComposerAgentSheet } from "../models/ComposerAgentSheet";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export function NewThreadModelPicker({
  state,
  visible,
  onClose,
}: {
  state: State;
  visible: boolean;
  onClose: () => void;
}) {
  const { worker, sections, selected, serviceTier, permissionMode } = state;

  return (
    <ComposerAgentSheet
      worker={worker}
      preferFavorites
      visible={visible}
      onClose={onClose}
      sections={sections}
      choice={selected}
      onModel={(choice) => state.pickModel(choice.key)}
      effort={state.effort}
      canResetEffort={
        Boolean(state.message.persistent?.choices.effort) || state.effort !== (selected?.defaultEffort ?? "")
      }
      onEffort={state.setEffort}
      serviceTier={serviceTier}
      hasConfiguredSpeed={state.hasConfiguredSpeed}
      onSpeed={state.setServiceTier}
      permission={permissionMode}
      provider={selected?.provider}
      onPermission={state.setPermission}
    />
  );
}

export function ProjectPicker({ state, visible, onClose }: { state: State; visible: boolean; onClose: () => void }) {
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
