import { messageTimestamp } from "../sql-values.ts";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import type { CreationProgress } from "../core/thread-progress.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  LEGACY_WORKTREE_QUERY_TIMEOUT_MS,
  WORKTREE_CHECKOUT_DEADLINE,
  WORKTREE_PREPARATION_TIMEOUT_MS,
  WORKTREE_QUERY_TIMEOUT_MS,
} from "@canopy/domain/worktree-timing";
import type { WorktreeRow } from "../store/index.ts";
import { isAbsolutePath, isWithinWorkspace, normalizePath, pathStyle } from "../store/paths.ts";
import { coreState, InvalidError, UnavailableError } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { initialBranch } from "./branch-names.ts";
import { resolveScope, settingsJson, settingsProblem, type ResolvedScope } from "./settings.ts";
import { selectWorktree, mergeWorktrees } from "./discovery.ts";

/** Git worktrees in the gateway (docs/worktrees.md): settings scopes, refs for the composer, new worktrees. */

const REFS_TIMEOUT_MS = 20_000;

/** The owner's workspace and its project; a workspace of someone else's project is not found. */
export async function ownWorkspace(hostContext: GatewayCore, workspaceInput: string) {
  const workspaceId = workspaceInput.toLowerCase();
  const projects = await coreRun(hostContext, (s) => s.listProjects(hostContext[coreState].options.userId));
  const project = projects.find((p) => p.workspaces.some((w) => w.id === workspaceId));
  const workspace = project?.workspaces.find((w) => w.id === workspaceId);

  if (!project || !workspace) throw new InvalidError("workspace not found");
  const worker = (await coreWorkers(hostContext)).find((w) => w.id === workspace.workerId && !w.nodeId);

  if (!worker) throw new InvalidError("worker not found");

  return { project, workspace, worker };
}

/** A scope names the owner's project and a worker the owner may use (empty = all). */
async function checkScope(hostContext: GatewayCore, projectId: string, workerId: string): Promise<void> {
  if (projectId) {
    const projects = await coreRun(hostContext, (s) => s.listProjects(hostContext[coreState].options.userId));

    if (!projects.some((p) => p.id === projectId && p.kind !== "scratch")) throw new InvalidError("project not found");
  }

  if (workerId && !(await coreWorkers(hostContext)).some((w) => w.id === workerId && !w.nodeId))
    throw new InvalidError("worker not found");
}

export async function coreWorktreeScope(
  hostContext: GatewayCore,
  projectId: string,
  workerId: string,
): Promise<ResolvedScope> {
  const rows = await coreRun(hostContext, (s) =>
    s.worktreeScopes(hostContext[coreState].options.userId, projectId || null, workerId || null),
  );

  return resolveScope(rows, projectId || null, workerId || null);
}

function scopeResponse(projectId: string, workerId: string, scope: ResolvedScope): ui.WorktreeSettingsResponse {
  return create(ui.WorktreeSettingsResponseSchema, {
    projectId,
    workerId,
    settings: scope.own,
    inherited: scope.inherited,
    effective: scope.effective,
    version: scope.version,
    inheritedSources: scope.inheritedSources,
  });
}

export function toUiWorktree(row: WorktreeRow): ui.ThreadWorktree {
  return create(ui.ThreadWorktreeSchema, {
    id: row.id,
    branch: row.branch,
    path: row.path,
    baseRef: row.base_ref,
    repoRoot: row.repo_root,
    workerId: row.worker_id,
    createdAt: messageTimestamp(row.created_at),
    ...(row.removed_at && { removedAt: messageTimestamp(row.removed_at) }),
    detachedCommit: row.detached_commit,
    provisionalBranch: row.branch_source === "provisional",
    external: row.external,
  });
}

/** The worker's open link when it offers worktrees; otherwise why not (offline is Unavailable). */
function worktreeLink(hostContext: GatewayCore, workerId: string) {
  const connection = hostContext.link.connections.get(workerId);

  if (connection?.isOpen && !connection.hello.capabilities.includes("worktrees"))
    return { connection: undefined, detail: "This worker's Canopy version does not support worktrees. Update it." };

  return { connection, detail: "" };
}

export async function createWorktree(
  hostContext: GatewayCore,
  request: ui.CreateThreadRequest,
  progress?: CreationProgress,
  creation?: { id: string; commandId: string; branch?: string; expectedRoot?: string },
) {
  const { project, workspace, worker } = await ownWorkspace(hostContext, request.workspaceId);

  if (project.id !== request.projectId) throw new InvalidError("workspace not found");

  if (creation?.expectedRoot && workspace.rootPath !== creation.expectedRoot)
    throw new InvalidError("The workspace changed. Retry from its current checkout.");

  if (project.kind === "scratch") throw new InvalidError("a no-project thread has no repository for a worktree");
  const { connection, detail } = worktreeLink(hostContext, workspace.workerId);

  if (connection === undefined && detail) throw new InvalidError(detail);
  const settings = (await coreWorktreeScope(hostContext, project.id, workspace.workerId)).effective;
  const id = creation?.id ?? Bun.randomUUIDv7();

  const branch =
    creation?.branch ??
    initialBranch(settings, {
      message: request.initialMessage,
      title: request.title,
      shortId: id.slice(-8),
    });

  const semantic = !creation?.branch && settings.branchNaming === ui.BranchNaming.SEMANTIC;

  const detailed = connection?.hello.capabilities.includes("worktree_progress_v1");
  const extended = connection?.hello.capabilities.includes(WORKTREE_CHECKOUT_DEADLINE);

  if (!detailed) progress?.("create_worktree", "running");

  const result = await coreWorkerQuery(
    hostContext,
    workspace.workerId,
    {
      case: "createWorktree",
      value: {
        repoPath: workspace.rootPath,
        baseRef: request.baseRef,
        branch,
        location: settings.location ?? "",
        startFromRemote: !creation?.branch && (settings.startFromRemote ?? false),
        agentRequested: Boolean(creation?.branch),
        remote: settings.remote ?? "origin",
        ...(extended && { checkoutStartDeadlineMs: BigInt(Date.now() + WORKTREE_PREPARATION_TIMEOUT_MS) }),
      },
    },
    extended ? WORKTREE_QUERY_TIMEOUT_MS : LEGACY_WORKTREE_QUERY_TIMEOUT_MS,
    {
      ...(creation && { commandId: creation.commandId }),
      ...(creation?.branch && { requiredCapability: THREAD_WORKTREE_SWITCH_CAPABILITY }),
      queryProgress: (event) => {
        if (!detailed) return;

        if (event.step !== "check_workspace" && event.step !== "fetch_remote" && event.step !== "create_worktree")
          return;

        if (event.status !== "running" && event.status !== "completed" && event.status !== "skipped") return;
        progress?.(event.step, event.status, event.detail);
      },
    },
  );

  const info = result.worktree;
  const style = pathStyle(worker.os, workspace.rootPath);
  const root = settings.location || connection?.hello.worktreesRoot || "";

  // The worker computed the path under its root; trust it only there (docs/worktrees.md, "Bezpieczeństwo").
  if (
    !info?.path ||
    !root ||
    !isAbsolutePath(info.path, style) ||
    normalizePath(info.path, style) === normalizePath(root, style) ||
    !isWithinWorkspace(normalizePath(info.path, style), root, style, worker?.os)
  )
    throw new InvalidError("the worker created the worktree outside its root");

  const row = await coreRun(hostContext, (s) =>
    s.insertWorktree({
      id,
      owner_user_id: hostContext[coreState].options.userId,
      project_id: project.id,
      workspace_id: workspace.id,
      worker_id: workspace.workerId,
      repo_root: info.repoRoot,
      path: info.path,
      branch: info.branch,
      base_ref: info.baseRef,
      base_commit: info.baseCommit,
      location: settings.location ?? "",
      provisional: semantic,
    }),
  );

  if (!detailed) progress?.("create_worktree", "completed");

  return { row, semantic, location: settings.location ?? "" };
}

export interface PreparedWorkspace {
  readonly request: ui.CreateThreadRequest;
  readonly createdWorktree?: WorktreeRow;
  /** After the thread exists: ask the model for a semantic branch name (branch-naming.ts). */
  readonly nameLater?: { worktree: WorktreeRow; location: string };
}

export async function resolveWorkspaceMode(hostContext: GatewayCore, request: ui.CreateThreadRequest) {
  if (request.workspaceMode || request.parentThreadId) return request;
  const { project, workspace } = await ownWorkspace(hostContext, request.workspaceId);

  const mode =
    project.kind === "scratch"
      ? ui.WorkspaceMode.CHECKOUT
      : (await coreWorktreeScope(hostContext, project.id, workspace.workerId)).effective.defaultMode;

  return create(ui.CreateThreadRequestSchema, { ...request, workspaceMode: mode });
}

/**
 * CreateThread's workspace: create a requested worktree now; side threads inherit unless explicitly placed.
 * Resolve the directory here too so first-message file mentions use that placement.
 */
export async function corePrepareWorkspace(
  hostContext: GatewayCore,
  request: ui.CreateThreadRequest,
  progress?: CreationProgress,
  journalId?: string,
): Promise<PreparedWorkspace> {
  if (request.parentThreadId) {
    const parent = await coreRun(hostContext, (s) => s.thread(request.parentThreadId));

    if (parent.owner_user_id !== hostContext[coreState].options.userId) throw new InvalidError("thread not found");

    if (parent.workspace_id !== request.workspaceId || parent.project_id !== request.projectId)
      throw new InvalidError("a side thread runs in its parent's workspace");

    if (!request.workspaceMode || request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT)
      return { request: create(ui.CreateThreadRequestSchema, { ...request, cwd: parent.cwd ?? "" }) };
  } else if (request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT) {
    throw new InvalidError("inherit_parent requires a parent thread");
  }

  request = await resolveWorkspaceMode(hostContext, request);

  if (request.parentThreadId && request.workspaceMode === ui.WorkspaceMode.CHECKOUT)
    request = create(ui.CreateThreadRequestSchema, { ...request, cwd: "", worktreeId: "" });

  if (request.workspaceMode === ui.WorkspaceMode.EXISTING_WORKTREE) {
    const row = await selectWorktree(hostContext, request);

    return { request: create(ui.CreateThreadRequestSchema, { ...request, worktreeId: row.id, cwd: row.path }) };
  }

  if (request.workspaceMode !== ui.WorkspaceMode.NEW_WORKTREE) return { request };

  const made = await createWorktree(
    hostContext,
    request,
    progress,
    journalId ? { id: journalId, commandId: `schedule-worktree/${journalId}` } : undefined,
  );

  const next = create(ui.CreateThreadRequestSchema, { ...request, worktreeId: made.row.id, cwd: made.row.path });

  return {
    request: next,
    createdWorktree: made.row,
    ...(made.semantic &&
      request.initialMessage.trim() && { nameLater: { worktree: made.row, location: made.location } }),
  };
}

export interface CoreWorktreesMethods {
  getWorktreeSettings(request: ui.GetWorktreeSettingsRequest): Promise<ui.WorktreeSettingsResponse>;
  updateWorktreeSettings(request: ui.UpdateWorktreeSettingsRequest): Promise<ui.WorktreeSettingsResponse>;
  listGitRefs(request: ui.ListGitRefsRequest): Promise<ui.ListGitRefsResponse>;
}

export const coreWorktreesMethods: CoreWorktreesMethods = {
  async getWorktreeSettings(this: GatewayCore, request) {
    const projectId = request.projectId.toLowerCase();
    const workerId = request.workerId.toLowerCase();
    await checkScope(this, projectId, workerId);

    return scopeResponse(projectId, workerId, await coreWorktreeScope(this, projectId, workerId));
  },

  async updateWorktreeSettings(this: GatewayCore, request) {
    const projectId = request.projectId.toLowerCase();
    const workerId = request.workerId.toLowerCase();
    await checkScope(this, projectId, workerId);
    const settings = request.settings ?? create(ui.WorktreeSettingsSchema);
    const worker = (await coreWorkers(this)).find((w) => w.id === workerId);
    const style = pathStyle(worker?.os ?? "", settings.location ?? "");
    const problem = settingsProblem(settings, (path) => isAbsolutePath(path, style));

    if (problem) throw new InvalidError(problem);
    await coreRun(this, (s) =>
      s.saveWorktreeScope({
        ownerUserId: this[coreState].options.userId,
        projectId: projectId || null,
        workerId: workerId || null,
        settings: settingsJson(settings),
        expectedVersion: request.expectedVersion,
      }),
    );

    return this.getWorktreeSettings(create(ui.GetWorktreeSettingsRequestSchema, { projectId, workerId }));
  },

  /** Refs of the workspace's repository and earlier worktrees there, for the new-thread composer. */
  async listGitRefs(this: GatewayCore, request) {
    const { project, workspace } = await ownWorkspace(this, request.workspaceId);
    const settings = (await coreWorktreeScope(this, project.id, workspace.workerId)).effective;

    if (project.kind === "scratch")
      return create(ui.ListGitRefsResponseSchema, { supported: false, detail: "No project has no repository" });
    const { detail } = worktreeLink(this, workspace.workerId);

    if (detail) return create(ui.ListGitRefsResponseSchema, { supported: false, detail, settings });

    const worktrees = await coreRun(this, (s) =>
      s.listWorktrees(this[coreState].options.userId, project.id, workspace.workerId, workspace.id),
    );

    const result = await coreWorkerQuery(
      this,
      workspace.workerId,
      {
        case: "listGitRefs",
        value: {
          repoPath: workspace.rootPath,
          remote: settings.remote ?? "origin",
          knownPaths: worktrees.map((row) => row.path),
        },
      },
      REFS_TIMEOUT_MS,
    );

    if (!result.gitRefs) throw new UnavailableError("the worker did not list the refs");

    const discovered = this.link.connections
      .get(workspace.workerId)
      ?.hello.capabilities.includes("git_worktree_discovery")
      ? result.gitRefs
      : undefined;

    return create(ui.ListGitRefsResponseSchema, {
      supported: true,
      refs: result.gitRefs,
      worktrees: mergeWorktrees(worktrees, discovered, workspace),
      detail: discovered?.worktreesDetail ?? "",
      settings,
    });
  },
};
