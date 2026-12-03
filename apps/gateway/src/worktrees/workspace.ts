import { messageTimestamp } from "../sql-values.ts";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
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
import { InvalidError, UnavailableError } from "../errors.ts";
import { storeRun, type WorktreeHost, type WorktreeProgress } from "./ports.ts";
import { worktreeScope } from "./settings-scope.ts";
import { initialBranch } from "./branch-names.ts";
import { selectWorktree, mergeWorktrees } from "./discovery.ts";

/** Git worktrees in the gateway (docs/worktrees.md): settings scopes, refs for the composer, new worktrees. */

const REFS_TIMEOUT_MS = 20_000;

/** The owner's workspace and its project; a workspace of someone else's project is not found. */
export async function ownWorkspace(host: WorktreeHost, workspaceInput: string) {
  const workspaceId = workspaceInput.toLowerCase();
  const projects = await storeRun(host, (s) => s.listProjects(host.userId));
  const project = projects.find((p) => p.workspaces.some((w) => w.id === workspaceId));
  const workspace = project?.workspaces.find((w) => w.id === workspaceId);

  if (!project || !workspace) throw new InvalidError("workspace not found");
  const worker = (await host.workers()).find((w) => w.id === workspace.workerId && !w.nodeId);

  if (!worker) throw new InvalidError("worker not found");

  return { project, workspace, worker };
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
function worktreeLink(host: WorktreeHost, workerId: string) {
  const connection = host.connection(workerId);

  if (connection?.isOpen && !connection.hello.capabilities.includes("worktrees"))
    return { connection: undefined, detail: "This worker's Canopy version does not support worktrees. Update it." };

  return { connection, detail: "" };
}

export async function createWorktree(
  host: WorktreeHost,
  request: ui.CreateThreadRequest,
  progress?: WorktreeProgress,
  creation?: { id: string; commandId: string; branch?: string; expectedRoot?: string },
) {
  const { project, workspace, worker } = await ownWorkspace(host, request.workspaceId);

  if (project.id !== request.projectId) throw new InvalidError("workspace not found");

  if (creation?.expectedRoot && workspace.rootPath !== creation.expectedRoot)
    throw new InvalidError("The workspace changed. Retry from its current checkout.");

  if (project.kind === "scratch") throw new InvalidError("a no-project thread has no repository for a worktree");
  const { connection, detail } = worktreeLink(host, workspace.workerId);

  if (connection === undefined && detail) throw new InvalidError(detail);
  const settings = (await worktreeScope(host, project.id, workspace.workerId)).effective;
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

  const result = await host.workerQuery(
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

  const row = await storeRun(host, (s) =>
    s.insertWorktree({
      id,
      owner_user_id: host.userId,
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

export async function resolveWorkspaceMode(host: WorktreeHost, request: ui.CreateThreadRequest) {
  if (request.workspaceMode || request.parentThreadId) return request;
  const { project, workspace } = await ownWorkspace(host, request.workspaceId);

  const mode =
    project.kind === "scratch"
      ? ui.WorkspaceMode.CHECKOUT
      : (await worktreeScope(host, project.id, workspace.workerId)).effective.defaultMode;

  return create(ui.CreateThreadRequestSchema, { ...request, workspaceMode: mode });
}

/**
 * CreateThread's workspace: create a requested worktree now; side threads inherit unless explicitly placed.
 * Resolve the directory here too so first-message file mentions use that placement.
 */
export async function prepareWorkspace(
  host: WorktreeHost,
  request: ui.CreateThreadRequest,
  progress?: WorktreeProgress,
  journalId?: string,
): Promise<PreparedWorkspace> {
  if (request.parentThreadId) {
    const parent = await storeRun(host, (s) => s.thread(request.parentThreadId));

    if (parent.owner_user_id !== host.userId) throw new InvalidError("thread not found");

    if (parent.workspace_id !== request.workspaceId || parent.project_id !== request.projectId)
      throw new InvalidError("a side thread runs in its parent's workspace");

    if (!request.workspaceMode || request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT)
      return { request: create(ui.CreateThreadRequestSchema, { ...request, cwd: parent.cwd ?? "" }) };
  } else if (request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT) {
    throw new InvalidError("inherit_parent requires a parent thread");
  }

  request = await resolveWorkspaceMode(host, request);

  if (request.parentThreadId && request.workspaceMode === ui.WorkspaceMode.CHECKOUT)
    request = create(ui.CreateThreadRequestSchema, { ...request, cwd: "", worktreeId: "" });

  if (request.workspaceMode === ui.WorkspaceMode.EXISTING_WORKTREE) {
    const row = await selectWorktree(host, request);

    return { request: create(ui.CreateThreadRequestSchema, { ...request, worktreeId: row.id, cwd: row.path }) };
  }

  if (request.workspaceMode !== ui.WorkspaceMode.NEW_WORKTREE) return { request };

  const made = await createWorktree(
    host,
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

/** Refs of the workspace's repository and earlier worktrees there, for the new-thread composer. */
export async function listGitRefs(host: WorktreeHost, request: ui.ListGitRefsRequest): Promise<ui.ListGitRefsResponse> {
  const { project, workspace } = await ownWorkspace(host, request.workspaceId);
  const settings = (await worktreeScope(host, project.id, workspace.workerId)).effective;

  if (project.kind === "scratch")
    return create(ui.ListGitRefsResponseSchema, { supported: false, detail: "No project has no repository" });
  const { detail } = worktreeLink(host, workspace.workerId);

  if (detail) return create(ui.ListGitRefsResponseSchema, { supported: false, detail, settings });

  const worktrees = await storeRun(host, (s) =>
    s.listWorktrees(host.userId, project.id, workspace.workerId, workspace.id),
  );

  const result = await host.workerQuery(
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

  const discovered = host.connection(workspace.workerId)?.hello.capabilities.includes("git_worktree_discovery")
    ? result.gitRefs
    : undefined;

  return create(ui.ListGitRefsResponseSchema, {
    supported: true,
    refs: result.gitRefs,
    worktrees: mergeWorktrees(worktrees, discovered, workspace),
    detail: discovered?.worktreesDetail ?? "",
    settings,
  });
}
