import { create, fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { withProcessPriority } from "@canopy/process-governor";
import { dueResearchTrees, exclusiveResearchTree } from "../store/autoresearch-worktrees.ts";
import { closedThreadCleanup, matchesCleanup, mayMatchCleanup } from "./cleanup-policy.ts";
import { deliverRemoval, worktreeTarget } from "./lifecycle.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";
import { worktreeScope } from "./settings-scope.ts";

async function checkTree(host: WorktreeHost, id: string, signal: AbortSignal) {
  const { actions, userId } = host;
  const [row] = await storeRun(host, (s) => s.worktreeInventory(userId, "", "", id));

  // Pending commands are already reconciled by the shared startup/reconnect/hourly schedule.
  if (
    !row?.research_managed ||
    row.removal_token ||
    row.removed_at ||
    row.external ||
    row.busy ||
    row.archive_grace_period
  )
    return;
  const connection = host.connection(row.worker_id);

  if (!connection?.isOpen || !connection.hello.capabilities.includes("worktree_lifecycle")) return;
  const scope = () => worktreeScope(host, row.project_id, row.worker_id);
  const { effective } = await scope();

  if (!mayMatchCleanup(row, effective) || !(await actions.run(exclusiveResearchTree(row)))) return;
  signal.throwIfAborted();
  const target = worktreeTarget(row, effective);

  const result = await host.workerQuery(
    row.worker_id,
    { case: "scanWorktrees", value: { targets: [target], fetch: true, background: true } },
    60_000,
    { signal, requiredCapability: "worktree_lifecycle" },
  );

  const status = result.worktreeStatuses.find((entry) => entry.id === row.id);

  if (
    !status?.unchanged ||
    status.detail ||
    status.missing ||
    status.dirtyFiles ||
    status.unpushed ||
    status.headCommit !== row.base_commit ||
    status.branch !== row.branch
  )
    return;

  const reserved = await actions.transaction(async () => {
    const { effective: settings } = await scope();

    if (settings.remote !== effective.remote || !(await actions.run(exclusiveResearchTree(row)))) return;

    if (!matchesCleanup(row, status, settings) || connection !== host.connection(row.worker_id)) return;
    signal.throwIfAborted();

    // Never grant permission to force removal, delete the branch or track it for later deletion.
    const command = create(CommandSchema, {
      commandId: Bun.randomUUIDv7(),
      kind: {
        case: "removeWorktree",
        value: {
          target,
          expectedHeadCommit: row.base_commit,
          requireUnchanged: true,
          requireMerged: Boolean(settings.cleanupMerged && status.merged && !closedThreadCleanup(row, settings)),
        },
      },
    });

    return storeRun(host, (s) =>
      s.reserveWorktreeRemoval(
        userId,
        row,
        command,
        (current) =>
          current.research_managed &&
          current.all_archived === row.all_archived &&
          current.all_deleted === row.all_deleted &&
          matchesCleanup(current, status, settings),
      ),
    );
  });

  if (reserved) await deliverRemoval(host, reserved, fromBinary(CommandSchema, reserved.removal_command));
}

export async function cleanResearchTrees(host: WorktreeHost, signal: AbortSignal) {
  if (signal.aborted) return;
  const due = await host.actions.run(dueResearchTrees(host.userId));

  for (const row of due) {
    if (signal.aborted) return;

    try {
      await withProcessPriority("background", () => checkTree(host, row.worktree_id, signal));
    } catch {
      if (!signal.aborted) host.log("Autoresearch worktree cleanup unavailable. Will retry later.");
    }
  }
}
