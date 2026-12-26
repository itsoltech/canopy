import { threadSortModes } from "@canopy/domain/thread-order";
import { View } from "react-native";
import { IconButton } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { useColors } from "../../ui/theme";
import { ResearchThreadFilter } from "./ResearchThreadFilter";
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

export function SidebarFilterButton({
  anchor,
  project,
  size,
  onPress,
}: {
  anchor: PickerAnchor;
  project: string | undefined;
  size: "md" | "sm";
  onPress: () => void;
}) {
  const c = useColors("sidebar-header");
  const { includeAutoresearch } = useDevicePreferences().view;
  const active = project !== undefined || includeAutoresearch;

  const label = [
    "Filter threads",
    project !== undefined && (project ? `${project} selected` : "project filter active"),
    includeAutoresearch && "research threads included",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <IconButton
      ref={anchor}
      icon="funnel"
      label={label}
      size={size}
      variant={active ? "secondary" : "ghost"}
      color={active ? c.accent : undefined}
      onPress={onPress}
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
  const c = useColors();
  const projects = choices.filter((project) => !project.archivedAt);

  return (
    <PickerSheet
      anchor={anchor}
      title="Filter threads"
      visible={visible}
      onClose={onClose}
      value={projectId}
      onSelect={setProjectId}
      search={projects.length > 6 ? "Search projects" : undefined}
      footer={
        <View style={{ paddingHorizontal: 16, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.rule }}>
          <ResearchThreadFilter />
        </View>
      }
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
