import { create } from "@bufbuild/protobuf";
import { ui, type GitRefs, type GitWorktree } from "@canopy/contracts";
import type { WorktreeRow } from "../store/worktrees.ts";
import { messageTimestamp } from "../sql-values.ts";
import { InvalidError } from "../errors.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";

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

/** A stable opaque id before adoption; includes the workspace so it grants no cross-project authority. */
export function discoveredId(workspaceId: string, path: string): string {
  const hex = new Bun.CryptoHasher("sha256").update(`${workspaceId}\0${path}`).digest("hex");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export async function discoverWorkspace(host: WorktreeHost, workspace: ui.Workspace, fresh = false) {
  if (!canDiscover(host, workspace.workerId)) return undefined;

  const rows = await storeRun(host, (s) =>
    s.listWorktrees(host.userId, workspace.projectId, workspace.workerId, workspace.id),
  );

  return queryWorktrees(
    host,
    workspace,
    rows.map((row) => row.path),
    fresh,
  );
}

function canDiscover(host: WorktreeHost, workerId: string) {
  const connection = host.connection(workerId);

  return Boolean(connection?.isOpen && connection.hello.capabilities.includes("git_worktree_discovery"));
}

/** The worker's git worktrees of a workspace, given the registered paths it should also report on. */
export async function queryWorktrees(
  host: WorktreeHost,
  workspace: ui.Workspace,
  knownPaths: readonly string[],
  fresh = false,
) {
  if (!canDiscover(host, workspace.workerId)) return undefined;

  const result = await host.workerQuery(
    workspace.workerId,
    {
      case: "listGitRefs",
      value: { repoPath: workspace.rootPath, worktreesOnly: true, freshWorktrees: fresh, knownPaths: [...knownPaths] },
    },
    5_000,
  );

  return result.gitRefs;
}

function metadata(tree: GitWorktree) {
  return {
    branch: tree.branch,
    detachedCommit: tree.detached ? tree.headCommit.slice(0, 12) : "",
    locked: tree.locked,
    prunable: tree.prunable,
    missing: tree.missing,
    unavailableReason: tree.unavailableReason,
  };
}

export function mergeWorktrees(
  rows: readonly WorktreeRow[],
  discovered: GitRefs | undefined,
  workspace?: ui.Workspace,
): ui.ThreadWorktree[] {
  const live = new Map(discovered?.worktrees.map((tree) => [tree.path, tree]));
  const checkout = discovered?.repoRoot;

  const result = rows.flatMap((row) => {
    if (row.path === checkout) return [];
    const tree = live.get(row.path) ?? [...live.values()].find((tree) => tree.aliases.includes(row.path));

    if (tree && tree.path === checkout) return [];
    live.delete(tree?.path ?? row.path);

    return [
      create(ui.ThreadWorktreeSchema, {
        ...toUiWorktree(row),
        ...(tree
          ? metadata(tree)
          : discovered && !discovered.worktreesDetail
            ? { missing: true, unavailableReason: "Worktree no longer registered in git" }
            : row.external
              ? { unavailableReason: "Worktree unavailable. Refresh to retry." }
              : {}),
      }),
    ];
  });

  if (workspace)
    for (const tree of live.values()) {
      if (tree.path === checkout) continue;
      result.push(
        create(ui.ThreadWorktreeSchema, {
          id: discoveredId(workspace.id, tree.path),
          path: tree.path,
          repoRoot: checkout ?? "",
          workerId: workspace.workerId,
          external: true,
          ...metadata(tree),
        }),
      );
    }

  return result;
}

/** A selection is re-discovered without cache; no client-supplied path reaches a worker command. */
export async function selectWorktree(host: WorktreeHost, request: ui.CreateThreadRequest): Promise<WorktreeRow> {
  const { project, workspace } = await ownWorkspace(host, request.workspaceId);

  if (project.id !== request.projectId || project.kind === "scratch") throw new InvalidError("workspace not found");
  const owner = host.userId;
  const rows = await storeRun(host, (s) => s.listWorktrees(owner, project.id, workspace.workerId, workspace.id));
  const existing = rows.find((row) => row.id === request.worktreeId.toLowerCase());
  const discovered = await discoverWorkspace(host, workspace, true);

  if (!discovered) {
    if (existing?.external) throw new InvalidError("Reconnect and update this worker to use external worktrees.");

    return storeRun(host, (s) => s.ownWorktree(owner, request.worktreeId, project.id, workspace.id));
  }

  if (discovered.worktreesDetail) throw new InvalidError(discovered.worktreesDetail);

  const selected = mergeWorktrees(rows, discovered, workspace).find(
    (tree) => tree.id === (existing?.id ?? request.worktreeId),
  );

  if (!selected || selected.unavailableReason || selected.locked || selected.prunable || selected.missing)
    throw new InvalidError(selected?.unavailableReason || "Worktree unavailable. Refresh and choose a worktree.");

  return adoptWorktree(host, workspace, selected, existing);
}

export function adoptWorktree(
  host: WorktreeHost,
  workspace: ui.Workspace,
  selected: ui.ThreadWorktree,
  existing?: WorktreeRow,
) {
  const owner = host.userId;

  if (existing) return storeRun(host, (s) => s.ownWorktree(owner, existing.id, workspace.projectId, workspace.id));

  return storeRun(host, (s) =>
    s.insertWorktree({
      id: selected.id,
      owner_user_id: owner,
      project_id: workspace.projectId,
      workspace_id: workspace.id,
      worker_id: workspace.workerId,
      repo_root: selected.repoRoot,
      path: selected.path,
      branch: selected.branch,
      detachedCommit: selected.detachedCommit,
      base_ref: "",
      base_commit: "",
      external: true,
    }),
  );
}
