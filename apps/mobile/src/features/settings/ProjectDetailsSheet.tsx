import { router } from "expo-router";
import { RoomFinishPolicy } from "../bot-rooms/RoomFinishPolicy";
import { useAppearance } from "../../state/appearance";
import { ProjectRooms } from "../bot-rooms/ProjectRooms";
import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { useOverview } from "../../state/overview";
import { Button, Sheet } from "../../ui/components";
import { SettingsTopics } from "./SettingsTopics";
import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { SettingsInput } from "./SettingsInput";
import { ConfigNoticesFor } from "./ConfigNoticesFor";
import { ProjectWorktreeDefaults } from "./ProjectWorktreeDefaults";
import { useOpenSettingsSection } from "./navigation";
import { ResourceState, confirmAction, useSettingsResource } from "./resource";
import { ProjectDefaults, type ProjectResource } from "./ProjectDefaults";
import { ProjectColorSetting } from "./ProjectColorSetting";
import { ProjectImageSetting } from "./ProjectImageSetting";
import { ProjectSecrets } from "./ProjectSecrets";
import { useProjectDetails } from "../computers/project-details";
import { AddWorkspace } from "./AddWorkspace";
import { WorkspaceRow } from "./WorkspaceRow";

/** Content lives inside the detail sheet so workspace actions open above it. */
export function ProjectDetailsSheet({
  project,
  defaultsProject,
  resource,
  onClose,
}: {
  project: ui.Project;
  defaultsProject: ui.Project;
  resource: ProjectResource;
  onClose: () => void;
}) {
  const details = useProjectDetails();
  const { botsEnabled, threadsEnabled } = useAppearance();
  const capabilities = useSettingsResource("GetClientCapabilities", (api) => api.getClientCapabilities({}));
  const canEditAppearance = !project.nodeId && project.kind !== "scratch";

  // Secrets stay on the gateway that owns the project; a linked computer's project is managed there.
  const secrets =
    !project.nodeId && project.kind !== "scratch" && !!capabilities.data?.methods.includes("ListProjectSecrets");

  return (
    <ResourceState resource={resource}>
      <ConfigNoticesFor
        match={(notice) =>
          ["project", "project_settings", "worktree_policy"].includes(notice.kind) && notice.localId === project.id
        }
        onChanged={resource.reload}
      />
      <SettingsTopics
        scopeKey={`project:${project.id}`}
        topics={[
          {
            id: "workspaces",
            label: "Workspaces",
            content: <ProjectWorkspaces project={project} places={details.places(project)} />,
          },
          {
            id: "rooms",
            label: "Rooms",
            hidden:
              !!project.nodeId ||
              project.kind !== "project" ||
              !botsEnabled ||
              !capabilities.data?.methods.includes("ListBotRooms"),
            content: <ProjectRooms projectId={project.id} onClose={onClose} />,
          },
          {
            id: "threads",
            label: "Threads",
            hidden: !!project.nodeId,
            content: (
              <>
                <ProjectDefaults project={defaultsProject} resource={resource} />
                {project.kind === "project" && !project.archivedAt && threadsEnabled && (
                  <RoomFinishPolicy
                    kind="project"
                    id={project.id}
                    onOpenThread={(id) => {
                      onClose();
                      router.push({ pathname: "/thread/[id]", params: { id } });
                    }}
                  />
                )}
              </>
            ),
          },
          {
            id: "secrets",
            label: "Logins and secrets",
            hidden: !secrets,
            content: (
              <ProjectSecrets
                projectId={project.id}
                logins={!!capabilities.data?.methods.includes("PutProjectLogin")}
              />
            ),
          },
          {
            id: "details",
            label: "Project details",
            hidden: !!project.nodeId,
            content: (
              <>
                <SettingsGroup title="Project" description={details.places(project)}>
                  <SettingsInput
                    title="Project name"
                    value={project.name}
                    busy={resource.busy}
                    onSave={async (name) =>
                      !!(await resource.run((api) => api.renameProject({ projectId: project.id, name })))
                    }
                  />
                  {canEditAppearance && <ProjectImageSetting project={project} resource={resource} />}
                  {canEditAppearance && <ProjectColorSetting project={project} resource={resource} />}
                </SettingsGroup>
                {project.kind === "project" && (
                  <ArchiveProject project={project} resource={resource} onClose={onClose} />
                )}
              </>
            ),
          },
        ]}
      />
    </ResourceState>
  );
}

function ArchiveProject({
  project,
  resource,
  onClose,
}: {
  project: ui.Project;
  resource: ProjectResource;
  onClose: () => void;
}) {
  return (
    <SettingsGroup>
      <SettingsRow
        title="Archive project"
        description="Remove the project and its threads from Canopy. Files stay on the workers."
        control={
          <Button
            title="Archive project…"
            variant="danger"
            disabled={resource.busy}
            onPress={() =>
              confirmAction(
                "Archive project",
                `This archives “${project.name}” and its threads. Running turns stop and Canopy cancels the project's schedules. Files stay on the workers.`,
                () =>
                  void resource
                    .run((api) => api.archiveProject({ projectId: project.id }, { timeoutMs: 60_000 }))
                    .then((result) => {
                      if (result) onClose();
                    }),
              )
            }
          />
        }
      />
    </SettingsGroup>
  );
}

function ProjectWorkspaces({ project, places }: { project: ui.Project; places: string }) {
  const { workers, computers } = useOverview();
  const openSettingsSection = useOpenSettingsSection();
  const [adding, setAdding] = useState(false);
  const [addingWorkspace, setAddingWorkspace] = useState(false);

  return (
    <>
      {project.nodeId ? (
        <SettingsGroup title="Project" description={places}>
          <SettingsRow
            title={project.name}
            description={
              projectAwayReason(project, workers, computers) ?? "This project is on a linked computer. Manage it there."
            }
          />
        </SettingsGroup>
      ) : null}
      <SettingsGroup
        title="Workspaces"
        description="New threads run in these directories on your workers."
        actions={<Button title="Add workspace" onPress={() => setAdding(true)} />}
      >
        {project.workspaces.length ? (
          project.workspaces.map((workspace) => <WorkspaceRow key={workspace.id} workspace={workspace} />)
        ) : (
          <SettingsRow title="No workspaces yet" description="Add a directory on a worker to start threads." />
        )}
      </SettingsGroup>
      {!project.nodeId && (
        <ProjectWorktreeDefaults
          projectId={project.id}
          onOpen={() => openSettingsSection("worktrees", { projectId: project.id })}
        />
      )}
      <Sheet title="Add workspace" visible={adding} scroll={false} onClose={() => !addingWorkspace && setAdding(false)}>
        {adding && <AddWorkspace project={project} onBusy={setAddingWorkspace} onSaved={() => setAdding(false)} />}
      </Sheet>
    </>
  );
}
