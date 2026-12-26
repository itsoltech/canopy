import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { useProjectDetails } from "../computers/project-details";
import { ModelPickerSheet } from "../models/ModelPicker";
import { ModelRefreshButton } from "../models/ModelRefreshButton";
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
  const { worker, sections, selected } = state;

  return (
    <ModelPickerSheet
      title="Model"
      visible={visible}
      onClose={onClose}
      sections={visible ? sections : []}
      value={selected?.key}
      searchAction={(key) =>
        worker && <ModelRefreshButton key={worker.id} worker={worker} section={sections.find((s) => s.key === key)} />
      }
      instanceTabs
      showProfile
      preferFavorites
      onSelect={(choice) => state.pickModel(choice.key)}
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
          badge: away ? "Offline" : choice.workspaces.length ? undefined : "No workspace",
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
