import type { ui } from "@canopy/contracts";
import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
import { PLAIN } from "../api/routed-context.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { ownWorkspace } from "../worktrees/core-worktrees.ts";
import { deleteDefinition, importDefinition, listDefinitions, saveDefinition } from "./definitions.ts";
import { adoptLegacyRoles } from "./legacy.ts";
import { requireProjectAgentRoles } from "./settings.ts";

export type ProjectRoleScope = { projectId?: string; workspaceId?: string; threadId?: string; worktreeId?: string };

export type ProjectRoleQueryOptions = { signal?: AbortSignal; metadataOnly?: boolean; slug?: string };

/** Older clients identify a project by one of its workspaces or threads. */
async function resolveProject(core: GatewayCore, scope: ProjectRoleScope) {
  let projectId = scope.projectId;
  const { threadId } = scope;

  if (threadId) {
    if (!PLAIN.test(threadId)) throw new InvalidError("Thread unavailable.");
    const thread = await coreRun(core, (store) => store.thread(threadId));

    if (thread.owner_user_id !== core[coreState].options.userId || thread.deleted_at || thread.runtime !== "worker")
      throw new InvalidError("Thread unavailable.");

    if (scope.workspaceId && scope.workspaceId !== thread.workspace_id)
      throw new InvalidError("The thread is not in this project workspace.");

    if (scope.worktreeId && scope.worktreeId !== thread.worktree_id)
      throw new InvalidError("The thread is not in this worktree.");

    if (projectId && projectId !== thread.project_id) throw new InvalidError("The thread is not in this project.");
    projectId = thread.project_id;
  } else if (scope.workspaceId) {
    const { project } = await ownWorkspace(core, scope.workspaceId);

    if (projectId && projectId !== project.id) throw new InvalidError("The workspace is not in this project.");
    projectId = project.id;
  }

  if (!projectId || !PLAIN.test(projectId)) throw new InvalidError("Choose a project to use agent roles.");
  await requireProjectAgentRoles(core, projectId);

  return projectId;
}

export async function getProjectAgentRoles(
  core: GatewayCore,
  scope: ProjectRoleScope,
  options?: ProjectRoleQueryOptions,
) {
  if (options?.slug && !PROJECT_AGENT_ROLE_SLUG.test(options.slug))
    throw new InvalidError("Choose a valid project agent role slug.");

  const projectId = await resolveProject(core, scope);

  if (options?.slug) {
    const current = await listDefinitions(core, projectId, options);

    if (current.roles.length) return current;
  }

  const issues = await adoptLegacyRoles(core, projectId, options?.signal, options?.slug);
  const catalogue = await listDefinitions(core, projectId, options);
  catalogue.issues.push(...issues);

  return catalogue;
}

export async function saveProjectAgentRole(
  core: GatewayCore,
  request: ui.SaveProjectAgentRoleRequest,
  signal?: AbortSignal,
) {
  if (!request.role) throw new InvalidError("Choose a role to save.");
  const projectId = await resolveProject(core, request);

  // A pre-upgrade editor can still hold the file revision before this gateway has imported the role.
  const current = request.role.revision && (await listDefinitions(core, projectId, { slug: request.role.slug }));

  if (!current || !current.roles.length) await adoptLegacyRoles(core, projectId, signal);

  return saveDefinition(core, projectId, request.role);
}

export async function importProjectAgentRole(
  core: GatewayCore,
  request: ui.ImportProjectAgentRoleRequest,
  signal?: AbortSignal,
) {
  const projectId = await resolveProject(core, request);
  await adoptLegacyRoles(core, projectId, signal);

  return importDefinition(core, projectId, request.slug, request.markdown);
}

export async function deleteProjectAgentRole(core: GatewayCore, request: ui.DeleteProjectAgentRoleRequest) {
  const projectId = await resolveProject(core, request);
  await deleteDefinition(core, projectId, request.slug, request.revision);

  return {};
}
