import { useState } from "react";
import { useIsFocused } from "expo-router";
import { createSettingsViewState } from "./SettingsScroll";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { Button, Sheet } from "../../ui/components";
import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { ResourceState, useSettingsResource } from "./resource";
import { Skeleton, SkeletonScope } from "../../ui/Skeleton";
import { AddProjectSheet } from "./AddProject";
import { ProjectSettingsRow } from "./ProjectSettingsRow";
import { ProjectDetailsSheet } from "./ProjectDetailsSheet";
import { useDiscovery } from "../explore/actions";
import { useSetupTask } from "./ConnectorTask";

const useSelectedProject = createSettingsViewState<string | undefined>(undefined);

export function ProjectSettings() {
  const discovery = useDiscovery();
  const task = useSetupTask();
  const { tipsEnabled } = useAppearance();
  const { projects: records, projectChoices, loaded } = useOverview();
  const resource = useSettingsResource("GetSettings", (api) => api.getSettings({}));
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useSelectedProject();
  const focused = useIsFocused();
  const projects = projectChoices.filter((project) => project.kind !== "scratch" && !project.archivedAt);

  const selected = projects.find(
    (project) => project.id === selectedId || project.projectIds.includes(selectedId ?? ""),
  );

  return (
    <ResourceState resource={resource}>
      <SettingsGroup
        title="Projects"
        description={projects.length ? "Choose a project to manage its workspaces and threads." : undefined}
        actions={<Button variant="primary" title="Add project" onPress={() => setAdding(true)} />}
      >
        {!loaded ? (
          <SkeletonScope loading>
            <Skeleton style={{ height: 48, width: "100%" }} />
          </SkeletonScope>
        ) : projects.length ? (
          projects.map((project) => (
            <ProjectSettingsRow key={project.id} project={project} onPress={() => setSelectedId(project.id)} />
          ))
        ) : (
          <SettingsRow
            title="No projects yet"
            description={
              task?.id === "review-pr"
                ? "Choose a directory with a GitHub repository to see its pull requests."
                : task
                  ? "Choose the directory on your computer that contains the files for this task."
                  : tipsEnabled
                    ? "Choose a project directory, such as one with invoices. Each project groups its threads and files."
                    : undefined
            }
            inlineControl="wrap"
            control={
              tipsEnabled && !task && <Button title="View example" onPress={() => discovery.explore("invoices")} />
            }
          />
        )}
      </SettingsGroup>
      <AddProjectSheet visible={adding} onClose={() => setAdding(false)} />
      <Sheet
        title={selected?.name ?? "Project"}
        visible={!!selected && focused}
        onClose={() => !resource.busy && setSelectedId(undefined)}
      >
        {selected && (
          <ProjectDetailsSheet
            key={selected.id}
            project={selected}
            onClose={() => setSelectedId(undefined)}
            defaultsProject={records.find((record) => record.id === selected.id) ?? selected}
            resource={resource}
          />
        )}
      </Sheet>
    </ResourceState>
  );
}
