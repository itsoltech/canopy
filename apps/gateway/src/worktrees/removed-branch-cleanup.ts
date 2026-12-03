import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import {
  finishRemovedBranch,
  lockRemovedBranch,
  removedBranchCandidates,
  reserveRemovedBranch,
  type RemovedBranchRow,
} from "../store/removed-branch-cleanup.ts";
import { worktreeScope } from "./settings-scope.ts";
import { mergedProof } from "./lifecycle.ts";
import type { WorktreeHost } from "./ports.ts";

async function cleanupCandidate(host: WorktreeHost, row: RemovedBranchRow, stop?: AbortSignal) {
  const connection = host.connection(row.worker_id);

  if (!connection?.isOpen || !connection.hello.capabilities.includes("archived_branch_cleanup")) return;

  const { actions } = host;

  if (row.removal_token) {
    // Never authorize a second deletion on replay. The worker returns the existing result or journals a no-op.
    const result = await connection.sendCommand(
      { case: "cleanupRemovedBranch", value: { reconcileOnly: true } },
      90_000,
      row.removal_token,
    );

    await actions.run(finishRemovedBranch(row, row.removal_token, result));

    return;
  }

  const removal = fromBinary(CommandSchema, row.branch_cleanup_source);

  if (removal.kind.case !== "removeWorktree") return;
  const { expectedHeadCommit, target, trackBranchForCleanup } = removal.kind.value;

  if (!trackBranchForCleanup || !target?.branch || target.branch !== row.branch || target.id !== row.id) return;

  const enabled = async () => (await worktreeScope(host, row.project_id, row.worker_id)).effective.deleteLocalBranch;

  if (!(await enabled())) return;

  const verified =
    target.mergedPrRepository &&
    (await mergedProof(host, row, target.mergedPrRepository, target.branch, expectedHeadCommit, stop));

  stop?.throwIfAborted();
  const attempt = Bun.randomUUIDv7();

  const admitted = await actions.transaction(async () => {
    if (!(await actions.run(reserveRemovedBranch(row, attempt))).length) return false;

    if ((await actions.run(lockRemovedBranch(row, attempt))) && (await enabled())) return true;
    await actions.run(finishRemovedBranch(row, attempt));

    return false;
  });

  if (!admitted) return;

  const result = await connection.sendCommand(
    {
      case: "cleanupRemovedBranch",
      value: {
        removalCommandId: removal.commandId,
        expectedHeadCommit,
        target: { ...target, mergedPrHead: verified ? expectedHeadCommit : "" },
      },
    },
    90_000,
    attempt,
  );

  await actions.run(finishRemovedBranch(row, attempt, result));
}

export async function cleanupRemovedBranches(
  host: WorktreeHost,
  projectId: string,
  workerId: string,
  stop?: AbortSignal,
) {
  const { actions, userId } = host;
  const candidates = await actions.run(removedBranchCandidates(userId, projectId, workerId));

  for (const row of candidates) {
    stop?.throwIfAborted();

    try {
      await cleanupCandidate(host, row, stop);
    } catch {
      if (!stop?.aborted) host.log(`Deferred branch cleanup for worktree ${row.id} will retry later`);
    }
  }
}
