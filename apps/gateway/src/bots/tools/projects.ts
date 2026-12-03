import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { define, json, jsonObject, label, object, str, type ToolContext, type ToolResult } from "./shared.ts";
import { currentBotProjectIds } from "../../core/bot-project-access.ts";
import { projectInBotScope } from "../project-scope.ts";

import { coreState } from "../../core/core-context.ts";
import {
  coreValidateWorkspaceDirectory,
  planWorkspaceCreation,
  planWorkspaceUpdate,
} from "../../core/core-projects.ts";

function workspaceAction(ctx: ToolContext, admit: () => ReturnType<typeof planWorkspaceCreation>): Promise<ToolResult> {
  return ctx.core[coreState].actions.workerAction(
    ctx.options.userId,
    ctx.turn,
    ctx.call,
    admit,
    async (plan, commit) => {
      const path = await coreValidateWorkspaceDirectory(ctx.core, plan.workerId, plan.path);

      return commit(async () => json(ui.WorkspaceSchema, await plan.save(path)));
    },
  );
}

export const projectTools = [
  define(
    "list_projects",
    "Projects: list the user's projects, including linked computers by machine name, with workspace ids, worker ids and root paths. Pass qualified ids unchanged. kind=scratch is the system No project; it cannot be renamed, archived or manually configured.",
    object({}),
    "Checking projects",
    async ({ core, turn }) => {
      const scope = await currentBotProjectIds(core, turn);
      const projects = (await core.linkedAgents.overview("bot-thread")).projects;

      return Promise.all(
        projects
          .filter((p) => projectInBotScope(scope, p.id))
          .map(async (p) => ({
            // Keep sidebar presentation data out of the bounded tool-result audit used by handoffs.
            ...jsonObject(ui.ProjectSchema, { ...p, createdAt: undefined, imageBase64: "" }),
            machine: await core.linkedAgents.machine(p.nodeId),
          })),
      );
    },
    "read",
  ),
  define(
    "create_project",
    "Projects: create a project, then use add_workspace to place it on a worker. Does not create a directory.",
    object({ name: str }, ["name"]),
    (a) => `Creating project ${label(a["name"], "a project")}`,
    ({ core, string, action }) =>
      action(async () => json(ui.ProjectSchema, await core.createProject(string("name", 200)))),
  ),
  define(
    "rename_project",
    "Projects: rename an existing project; workspace paths and thread titles remain independent.",
    object({ project_id: str, name: str }, ["project_id", "name"]),
    (a) => `Renaming ${label(a["project_name"], "a project")}`,
    ({ core, string, action }) =>
      action(async () =>
        json(ui.ProjectSchema, {
          ...(await core.renameProject(string("project_id"), string("name", 200))),
          imageBase64: "",
        }),
      ),
  ),
  define(
    "archive_project",
    "Projects: archive a project and its workspaces, archive its threads and cancel its schedules. Keeps history and files on workers. Requires approval.",
    object({ project_id: str }, ["project_id"]),
    (a) => `Archiving ${label(a["project_name"], "a project")}`,
    ({ core, string, action }) =>
      action(async () => {
        await core.archiveProject(string("project_id"));

        return { archived: true };
      }),
    "approval",
  ),
  define(
    "add_workspace",
    "Projects: add the project on an online worker at any existing absolute root_path accessible to its OS user (list_directory). Uses UI workspace validation. Directory creation is not supported by the UI; ask the user to create a missing directory on the worker.",
    object({ project_id: str, worker_id: str, root_path: str, label: str }, ["project_id", "worker_id", "root_path"]),
    (a) => `Adding ${label(a["project_name"], "a project")} to ${label(a["worker_name"], "a worker")}`,
    (ctx) =>
      workspaceAction(ctx, () =>
        planWorkspaceCreation(
          ctx.core,
          create(ui.CreateWorkspaceRequestSchema, {
            projectId: ctx.string("project_id"),
            workerId: ctx.string("worker_id"),
            rootPath: ctx.string("root_path"),
            label: ctx.optional("label"),
          }),
        ),
      ),
  ),
  define(
    "update_workspace",
    "Projects: change a workspace label or directory on the same worker. Existing threads retain their cwd; a new root_path must be absolute, exist and be accessible on the online worker.",
    object({ workspace_id: str, root_path: str, label: str }, ["workspace_id"]),
    "Updating a workspace",
    (ctx) => {
      const request = create(ui.UpdateWorkspaceRequestSchema, {
        workspaceId: ctx.string("workspace_id"),
        ...(ctx.args["label"] !== undefined && { label: ctx.optional("label") }),
      });

      if (ctx.args["root_path"] === undefined)
        return ctx.action(async () => json(ui.WorkspaceSchema, await ctx.core.updateWorkspace(request)));

      return workspaceAction(ctx, () => planWorkspaceUpdate(ctx.core, request, ctx.string("root_path")));
    },
  ),
  define(
    "remove_workspace",
    "Projects: remove a workspace from new thread placement, keeping files and existing threads. Requires approval.",
    object({ workspace_id: str }, ["workspace_id"]),
    "Removing a workspace",
    ({ core, string, action }) =>
      action(async () => {
        await core.removeWorkspace(string("workspace_id"));

        return { removed: true };
      }),
    "approval",
  ),
];
