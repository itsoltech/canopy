import { create } from "@bufbuild/protobuf";
import {
  ui,
  type ProjectAgentRolesOperation,
  ProjectAgentRolesQuerySchema,
  ProjectAgentRoleImportSchema,
} from "@canopy/contracts";
import { PROJECT_AGENT_ROLES_CAPABILITY } from "@canopy/domain/release/protocol";
import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
import { Code, ConnectError } from "@connectrpc/connect";
import { PLAIN } from "../api/routed-context.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError, UnavailableError } from "../core/core-context.ts";
import { WorkerQueryError } from "../core/core-mentions.ts";
import type { GatewayCore } from "../core/core.ts";
import { ownWorkspace } from "../worktrees/core-worktrees.ts";
import { discoverWorkspace, mergeWorktrees } from "../worktrees/discovery.ts";
import { requireProjectAgentRoles } from "./settings.ts";

export type ProjectRoleScope = { workspaceId: string; threadId?: string; worktreeId?: string };

type Checkout = { projectId: string; workerId: string; checkout: string };

export type ProjectRoleQueryOptions = { signal?: AbortSignal; metadataOnly?: boolean; slug?: string };

const TIMEOUT_MS = 10_000;
const MAX_MARKDOWN_BYTES = 64 * 1024;

async function resolveCheckout(core: GatewayCore, scope: ProjectRoleScope): Promise<Checkout> {
  if (scope.threadId && !PLAIN.test(scope.threadId)) throw new InvalidError("Thread unavailable.");
  const owner = core[coreState].options.userId;
  const thread = scope.threadId ? await coreRun(core, (store) => store.thread(scope.threadId!)) : undefined;

  if (thread && (thread.owner_user_id !== owner || thread.deleted_at || thread.runtime !== "worker"))
    throw new InvalidError("Thread unavailable.");

  if (thread && (!thread.workspace_id || (scope.workspaceId && scope.workspaceId !== thread.workspace_id)))
    throw new InvalidError("The thread is not in this project workspace.");

  if (thread && scope.worktreeId && scope.worktreeId !== thread.worktree_id)
    throw new InvalidError("The thread is not in this worktree.");

  const { workspace, project } = await ownWorkspace(core, thread?.workspace_id || scope.workspaceId);

  if (project.kind === "scratch" || (thread && thread.worker_id !== workspace.workerId))
    throw new InvalidError("Choose a project workspace to use agent roles.");
  await requireProjectAgentRoles(core, project.id);
  const worktreeId = thread?.worktree_id || scope.worktreeId;
  const workerId = workspace.workerId;

  if (!worktreeId) return { projectId: project.id, workerId, checkout: workspace.rootPath };
  const rows = await coreRun(core, (store) => store.listWorktrees(owner, project.id, workerId, workspace.id));
  const registered = rows.find((row) => row.id === worktreeId);

  if (thread && registered) return { projectId: project.id, workerId, checkout: registered.path };

  if (thread) throw new InvalidError("The thread's worktree is unavailable.");

  // Drafts can select an external worktree discovered from Git. Listing roles must not adopt it.
  const discovered = await discoverWorkspace(core, workspace, true);

  if (!discovered || discovered.worktreesDetail)
    throw new InvalidError(discovered?.worktreesDetail || "Reconnect this computer to inspect the selected worktree.");
  const selected = mergeWorktrees(rows, discovered, workspace).find((tree) => tree.id === worktreeId);

  if (!selected || selected.unavailableReason || selected.locked || selected.prunable || selected.missing)
    throw new InvalidError(selected?.unavailableReason || "Worktree unavailable. Refresh and choose a worktree.");

  return { projectId: project.id, workerId, checkout: selected.path };
}

async function roleCommand(
  core: GatewayCore,
  { projectId, workerId, checkout }: Checkout,
  action: ProjectAgentRolesOperation["action"],
  signal?: AbortSignal,
): Promise<ui.GetProjectAgentRolesResponse> {
  await requireProjectAgentRoles(core, projectId);
  const connection = core.link.connections.get(workerId);

  if (!connection?.isOpen) throw new UnavailableError("Reconnect this computer to use project agent roles.");

  if (!connection.hello.capabilities.includes(PROJECT_AGENT_ROLES_CAPABILITY))
    throw new UnavailableError("Update this computer's worker to use project agent roles.");

  const result = await connection.sendCommand(
    {
      case: "projectAgentRoles",
      value: { checkout, action },
    },
    TIMEOUT_MS,
    undefined,
    undefined,
    undefined,
    signal,
  );

  if (!result.ok) throw new WorkerQueryError(result.errorCode, result.errorMessage || result.errorCode);

  if (!result.projectAgentRoles)
    throw new ConnectError("The worker did not return the role catalog. Try again.", Code.Unavailable);

  return result.projectAgentRoles;
}

/** Scope for the UI and established threads. All checkout paths come from the owner's project or Git discovery. */
export async function getProjectAgentRoles(
  core: GatewayCore,
  scope: ProjectRoleScope,
  options?: ProjectRoleQueryOptions,
): Promise<ui.GetProjectAgentRolesResponse> {
  return getCheckoutProjectAgentRoles(core, await resolveCheckout(core, scope), options);
}

/** An internal caller may have just created a checkout before a corresponding worktree row exists. */
export function getCheckoutProjectAgentRoles(core: GatewayCore, target: Checkout, options?: ProjectRoleQueryOptions) {
  if (options?.slug && !PROJECT_AGENT_ROLE_SLUG.test(options.slug))
    throw new InvalidError("Choose a valid project agent role slug.");

  const value = create(ProjectAgentRolesQuerySchema, {
    metadataOnly: options?.metadataOnly ?? false,
    slug: options?.slug ?? "",
  });

  return roleCommand(core, target, { case: "list", value }, options?.signal);
}

async function mutateRole(
  core: GatewayCore,
  scope: ProjectRoleScope,
  action: ProjectAgentRolesOperation["action"],
  signal?: AbortSignal,
): Promise<ui.ProjectAgentRole> {
  const target = await resolveCheckout(core, scope);

  try {
    const result = await core.threadTransfers.writes.admit(target.workerId, target.checkout, () =>
      roleCommand(core, target, action, signal),
    );

    const role = result.roles[0];

    if (role) return role;
    throw new ConnectError("The worker did not confirm the role was saved. Refresh the list.", Code.Unavailable);
  } catch (error) {
    if (error instanceof WorkerQueryError && error.code === "ROLE_CONFLICT")
      throw new ConnectError(error.message, Code.Aborted);

    throw error;
  }
}

export function saveProjectAgentRole(core: GatewayCore, request: ui.SaveProjectAgentRoleRequest, signal?: AbortSignal) {
  const role = request.role;

  if (!role || !PROJECT_AGENT_ROLE_SLUG.test(role.slug))
    throw new InvalidError("Choose a valid project agent role slug.");

  if (role.revision && !/^[a-f0-9]{64}$/.test(role.revision)) throw new InvalidError("Refresh the role before saving.");

  if (
    role.name.length > 128 ||
    role.description.length > 2048 ||
    role.model.length > 192 ||
    role.provider.length > 192 ||
    role.effort.length > 64 ||
    Buffer.byteLength(role.instructions) > MAX_MARKDOWN_BYTES
  )
    throw new InvalidError("The role is too large. Keep each Markdown definition under 64 KiB.");
  const { slug, name, description, instructions, provider, model, effort, mainAgent, subagent, revision } = role;

  const value = create(ui.ProjectAgentRoleSchema, {
    slug,
    name,
    description,
    instructions,
    provider,
    model,
    effort,
    mainAgent,
    subagent,
    revision,
  });

  return mutateRole(core, request, { case: "save", value }, signal);
}

export function importProjectAgentRole(
  core: GatewayCore,
  request: ui.ImportProjectAgentRoleRequest,
  signal?: AbortSignal,
) {
  if (request.slug && !PROJECT_AGENT_ROLE_SLUG.test(request.slug))
    throw new InvalidError("Choose a valid project agent role slug.");

  if (!request.markdown || Buffer.byteLength(request.markdown) > MAX_MARKDOWN_BYTES)
    throw new InvalidError("Choose a Markdown role file up to 64 KiB.");

  const value = create(ProjectAgentRoleImportSchema, { slug: request.slug, markdown: request.markdown });

  return mutateRole(core, request, { case: "importMarkdown", value }, signal);
}
