import { threadSortModes } from "@canopy/domain/thread-order";
import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { useDevicePreferences } from "../settings/device-preferences";
import { useProjectDetails } from "../computers/project-details";
import type { useSidebarThreads } from "./useSidebarThreads";

import type { PickerAnchor } from "../../ui/PickerPopover";

interface PickerVisibility {
  anchor: PickerAnchor;
  visible: boolean;
  onClose: () => void;
}

export function SidebarSort({ anchor, visible, onClose }: PickerVisibility) {
  const device = useDevicePreferences();
  const { threadSortMode } = device.view;

  return (
    <PickerSheet
      anchor={anchor}
      title="Sort threads"
      visible={visible}
      onClose={onClose}
      value={threadSortMode}
      note={
        threadSortMode === "custom"
          ? "Hold a thread to drag within its section. Drop at the top to pin. Use Thread actions to move without dragging."
          : undefined
      }
      onSelect={(mode) => device.setView({ threadSortMode: mode })}
      sections={[{ options: [...threadSortModes] }]}
    />
  );
}

export function SidebarProjectFilter({
  anchor,
  choices,
  projectAway,
  setProjectId,
  projectId,
  visible,
  onClose,
}: PickerVisibility &
  Pick<ReturnType<typeof useSidebarThreads>, "choices" | "projectAway" | "setProjectId"> & {
    projectId: string;
  }) {
  const details = useProjectDetails();
  const projects = choices.filter((project) => !project.archivedAt);

  return (
    <PickerSheet
      anchor={anchor}
      title="Filter by project"
      visible={visible}
      onClose={onClose}
      value={projectId}
      onSelect={setProjectId}
      search={projects.length > 6 ? "Search projects" : undefined}
      sections={[
        {
          options: [{ value: "", label: "All projects", icon: "folder-open" }],
        },
        {
          options: projects.map((project) => {
            const away = projectAway(project);

            return {
              value: project.id,
              label: project.name,
              leading: <ProjectMark project={project} />,
              badge: away ? "Offline" : undefined,
              description: [away, details.detail(project)].filter(Boolean).join(" · "),
              keywords: project.aliases.join(" "),
              muted: Boolean(away),
            };
          }),
        },
      ]}
    />
  );
}
