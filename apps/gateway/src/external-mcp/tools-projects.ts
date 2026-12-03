import { ModelInfoSchema, ProfileModelsSchema, ui } from "@canopy/contracts";
import { Schema } from "effect";
import {
  emptyRequest,
  idempotentWrite,
  identifier,
  listPage,
  name,
  nonBlank,
  optional,
  pageFields,
  protoFields,
  read,
  unaryTool,
  write,
} from "./tools-definition.ts";

const method = ui.GatewayService.method;
const page = Schema.Struct(pageFields);

function workspaceView(workspace: ui.Workspace) {
  return protoFields(ui.WorkspaceSchema, workspace, ["id", "projectId", "workerId", "rootPath", "label"]);
}

function projectView(project: ui.Project) {
  return {
    ...protoFields(ui.ProjectSchema, project, ["id", "name", "slug", "kind", "archivedAt", "nodeId"]),
    workspaces: project.workspaces.map(workspaceView),
  };
}

function activeWorker(worker: ui.Worker) {
  return !worker.revokedAt;
}

function instanceView(instance: ui.WorkerInstance) {
  return {
    ...protoFields(ui.WorkerInstanceSchema, instance, ["id", "harness", "label", "agentId"]),
    enabled: instance.enabled,
    available: instance.available,
  };
}

export const projectTools = [
  unaryTool(
    "list_projects",
    "List visible projects and their workspace IDs, workers and directories. Use these IDs to place a new thread.",
    method.getOverview,
    page,
    (result, args) => listPage("projects", result.projects, args, projectView),
    read,
    emptyRequest,
  ),
  unaryTool(
    "list_workers",
    "List workers with their connection state and workspace capabilities.",
    method.getOverview,
    page,
    (result, args) =>
      listPage("workers", result.workers.filter(activeWorker), args, (worker) => ({
        ...protoFields(ui.WorkerSchema, worker, ["id", "name", "os", "arch", "nodeId"]),
        online: worker.online,
        worktrees: worker.worktrees,
        fullAccess: worker.fullAccess,
      })),
    read,
    emptyRequest,
  ),
  unaryTool(
    "list_providers",
    "List provider profiles and their availability by worker. A profile's id is the providerProfileId for a new thread.",
    method.getOverview,
    Schema.Struct({ workerId: optional(identifier), ...pageFields }),
    (result, args) =>
      listPage(
        "workers",
        result.workers.filter((worker) => activeWorker(worker) && (!args.workerId || args.workerId === worker.id)),
        args,
        (worker) => ({
          workerId: worker.id,
          online: worker.online,
          providers: worker.providerInstances.map(instanceView),
        }),
      ),
    read,
    emptyRequest,
  ),
  unaryTool(
    "list_models",
    "List the last reported models for a selected worker, including accepted model IDs and reasoning effort values.",
    method.listModels,
    Schema.Struct({ workerId: identifier }),
    (result) => ({
      workers: result.workers.map((worker) => ({
        workerId: worker.workerId,
        profiles: worker.profiles.map((profile) => ({
          ...protoFields(ProfileModelsSchema, profile, ["provider", "profileId"]),
          models: profile.models
            .filter((model) => !model.hidden)
            .map((model) =>
              protoFields(ModelInfoSchema, model, ["id", "displayName", "isDefault", "efforts", "defaultEffort"]),
            ),
        })),
      })),
    }),
    read,
  ),
  unaryTool(
    "create_project",
    "Create a project. Use attach_workspace to register an existing workspace directory on one of its workers.",
    method.createProject,
    Schema.Struct({ name }),
    (result) => ({ project: result.project ? projectView(result.project) : null }),
    write,
  ),
  unaryTool(
    "rename_project",
    "Rename a project.",
    method.renameProject,
    Schema.Struct({ projectId: identifier, name }),
    (result) => ({ project: result.project ? projectView(result.project) : null }),
    idempotentWrite,
  ),
  unaryTool(
    "attach_workspace",
    "Register an existing directory as a workspace in a project. Use an absolute path on the selected worker.",
    method.createWorkspace,
    Schema.Struct({ projectId: identifier, workerId: identifier, rootPath: nonBlank(4_096), label: optional(name) }),
    (result) => ({ workspace: result.workspace ? workspaceView(result.workspace) : null }),
    write,
  ),
];
