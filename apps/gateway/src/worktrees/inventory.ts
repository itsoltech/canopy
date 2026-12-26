import { ownerModuleEnabled } from "../store/module-access.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { InvalidError } from "../errors.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";
import type { WorktreeLifecycleRow } from "../store/worktree-lifecycle.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { deliverRemoval, pendingRemoval, removeEntry, scanEntry, worktreeTarget } from "./lifecycle.ts";
import { cleanupRemovedBranches } from "./removed-branch-cleanup.ts";
import { discoverWorkspace, mergeWorktrees, toUiWorktree } from "./discovery.ts";
import { inspectFailedWorktrees, type FailedWorktreeCandidate } from "./failed-cleanup.ts";
import type { WorktreeRow } from "../store/worktrees.ts";
import { worktreeScope } from "./settings-scope.ts";
import { mayMatchCleanup } from "./cleanup-policy.ts";

async function scheduledCandidate(
  host: WorktreeHost,
  row: WorktreeLifecycleRow,
  scopes: Map<string, ui.WorktreeSettings>,
): Promise<boolean> {
  const connection = host.connection(row.worker_id);

  if (row.external || !connection?.isOpen) return false;

  // A durable command must be reconciled even if the policy no longer matches.
  if (row.removal_command) return true;

  if (
    row.research_managed ||
    row.busy ||
    row.archive_grace_period ||
    !connection.hello.capabilities.includes("worktree_lifecycle")
  )
    return false;

  const scope = `${row.project_id}:${row.worker_id}`;
  let settings = scopes.get(scope);

  if (!settings) {
    settings = (await worktreeScope(host, row.project_id, row.worker_id)).effective;
    scopes.set(scope, settings);
  }

  // These settings only shortlist rows. scanEntry resolves current settings for the removal decision.
  return mayMatchCleanup(row, settings);
}

export async function revealWorktree(host: WorktreeHost, request: ui.RemoveWorktreeRequest): Promise<void> {
  const rows = await storeRun(host, (s) => s.worktreeInventory(host.userId, "", "", request.worktreeId));

  const row = rows[0];

  if (!row) throw new InvalidError("worktree not found");

  if (row.external) throw new InvalidError("Copy the path to open this external worktree.");
  const { entry, settings } = await scanEntry(host, row, false);

  if (!entry.status || entry.status.detail) throw new InvalidError(entry.detail);
  await host.workerQuery(row.worker_id, { case: "revealWorktree", value: worktreeTarget(row, settings) }, 20_000);
}

export async function listWorktrees(
  host: WorktreeHost,
  request: ui.ListWorktreesRequest,
): Promise<ui.ListWorktreesResponse> {
  const rows = await storeRun(host, (s) =>
    s.worktreeInventory(host.userId, request.projectId, request.workerId, request.worktreeId),
  );

  const entries = [];

  for (const row of rows) {
    try {
      entries.push((await scanEntry(host, row, false)).entry);
    } catch {
      entries.push(
        create(ui.WorktreeEntrySchema, {
          detail: "Status unavailable; refresh to retry",
          worktree: toUiWorktree(row),
        }),
      );
    }
  }

  if (!request.worktreeId) {
    await appendDiscovered(host, entries, rows, request.projectId, request.workerId, true);
  }

  return create(ui.ListWorktreesResponseSchema, { entries });
}

export async function cleanupWorktrees(
  host: WorktreeHost,
  request: ui.CleanupWorktreesRequest,
  scheduledStop?: AbortSignal,
): Promise<ui.ListWorktreesResponse> {
  const { actions, userId } = host;
  const enabled = () => actions.run(ownerModuleEnabled(userId, "threads"));

  if (!(await enabled())) return create(ui.ListWorktreesResponseSchema);

  const rows = await storeRun(host, (s) => s.worktreeInventory(host.userId, request.projectId, request.workerId));

  if (!request.dryRun) await cleanupRemovedBranches(host, request.projectId, request.workerId, scheduledStop);

  const entries = [];

  const scheduled = scheduledStop && {
    stop: scheduledStop,
    scopes: new Map<string, ui.WorktreeSettings>(),
    fetched: new Map<string, WorkerConnection>(),
  };

  for (const row of rows) {
    scheduledStop?.throwIfAborted();

    try {
      if (scheduled && !(await scheduledCandidate(host, row, scheduled.scopes))) continue;

      if (!(await enabled())) return create(ui.ListWorktreesResponseSchema, { entries });
      scheduledStop?.throwIfAborted();
      const pending = pendingRemoval(row);

      if (!request.dryRun && pending && host.connection(row.worker_id)?.isOpen) {
        const branchDeleted = await deliverRemoval(host, row, pending, "retry");
        entries.push(
          create(ui.WorktreeEntrySchema, {
            worktree: { id: row.id, branch: row.branch, path: row.path },
            removed: true,
            branchDeleted,
            detail: "Removed",
          }),
        );
        continue;
      }

      const { entry, settings } = await scanEntry(host, row, true, scheduled);
      scheduledStop?.throwIfAborted();

      if (!request.dryRun && entry.wouldRemove && entry.status) {
        entry.branchDeleted = await removeEntry(
          host,
          row,
          entry.status,
          settings,
          false,
          entry.status.headCommit,
          true,
          scheduledStop,
        );
        entry.removed = true;
        entry.detail = "Removed";
      }

      entries.push(entry);
    } catch (error) {
      entries.push(
        create(ui.WorktreeEntrySchema, {
          worktree: toUiWorktree(row),
          detail: error instanceof Error ? error.message : "Cleanup failed; will retry later",
        }),
      );
    }
  }

  if (!scheduledStop && (await enabled()))
    await appendDiscovered(host, entries, rows, request.projectId, request.workerId);

  return create(ui.ListWorktreesResponseSchema, { entries });
}

export async function removeWorktree(host: WorktreeHost, request: ui.RemoveWorktreeRequest): Promise<ui.WorktreeEntry> {
  const rows = await storeRun(host, (s) => s.worktreeInventory(host.userId, "", "", request.worktreeId));

  const row = rows[0];

  if (!row) throw new InvalidError("worktree not found");

  if (row.external) throw new InvalidError("Canopy cannot remove worktrees created outside Canopy.");
  const { entry, settings } = await scanEntry(host, row, true);

  if (!entry.status || entry.status.detail) throw new InvalidError(entry.detail);
  entry.branchDeleted = await removeEntry(
    host,
    row,
    entry.status,
    settings,
    request.confirmLocalChanges,
    request.expectedHeadCommit,
  );
  entry.removed = true;
  entry.detail = "Removed";

  return entry;
}

/** Owner-scoped workspace enumeration; linked workspaces are queried at their home gateway. */
async function discoveredInventory(
  host: WorktreeHost,
  projectId: string,
  workerId: string,
  registered: ReadonlySet<string>,
) {
  const projects = await storeRun(host, (s) => s.listProjects(host.userId));
  const allowedWorkers = new Set((await host.workers()).flatMap((worker) => (worker.nodeId ? [] : [worker.id])));
  const entries: { entry: ui.WorktreeEntry; candidate?: FailedWorktreeCandidate }[] = [];
  const seen = new Set<string>();

  for (const project of projects) {
    if (project.kind === "scratch" || (projectId && project.id !== projectId)) continue;

    for (const workspace of project.workspaces) {
      if (!allowedWorkers.has(workspace.workerId)) continue;

      if (workerId && workspace.workerId !== workerId) continue;
      // The stored worktrees remain visible when worker discovery is unavailable.
      const discovered = await discoverWorkspace(host, workspace).catch(() => undefined);

      const rows = await storeRun(host, (s) =>
        s.listWorktrees(host.userId, project.id, workspace.workerId, workspace.id),
      );

      for (const tree of mergeWorktrees(rows, discovered, workspace)) {
        if (!tree.external) continue;
        const key = `${workspace.workerId}\0${tree.path}`;

        if (seen.has(key) || registered.has(key)) continue;
        seen.add(key);
        entries.push({
          entry: create(ui.WorktreeEntrySchema, {
            worktree: tree,
            projectId: project.id,
            online: true,
            detail: tree.unavailableReason || "Created outside Canopy",
          }),
          ...(tree.locked &&
            !rows.some((row) => row.id === tree.id) && {
              candidate: { workspace, worktreeId: tree.id, path: tree.path },
            }),
        });
      }
    }
  }

  return entries;
}

async function appendDiscovered(
  host: WorktreeHost,
  entries: ui.WorktreeEntry[],
  rows: readonly WorktreeRow[],
  projectId: string,
  workerId: string,
  inspectFailed = false,
): Promise<void> {
  const registered = new Set(rows.map((row) => `${row.worker_id}\0${row.path}`));
  const discovered = await discoveredInventory(host, projectId, workerId, registered);

  if (inspectFailed) {
    const candidates = discovered.flatMap(({ entry, candidate }) => (candidate ? [{ entry, candidate }] : []));
    await inspectFailedWorktrees(host, candidates);
  }

  entries.push(...discovered.map(({ entry }) => entry));
}
