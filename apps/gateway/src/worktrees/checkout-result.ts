import { create } from "@bufbuild/protobuf";
import { ui, type Command, type CommandResult } from "@canopy/contracts";
import { finishCheckoutCommand } from "../store/checkout-commands.ts";
import { branchSwitchNotices, saveWorkspaceBranch } from "../store/thread-branches.ts";
import type { GitHeadValue } from "../store/worktrees.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";

/** With older workers a lost success has no journal receipt. Record only the HEAD actually observed. */
export async function finishCheckout(
  host: WorktreeHost,
  worker: string,
  result: CommandResult,
  observedHead?: GitHeadValue,
) {
  const { actions, userId } = host;
  const head = observedHead ?? result.switchedHead;

  const stored = await actions.transaction(async () => {
    const scope = await actions.run(finishCheckoutCommand(userId, worker, result));

    if (!scope) return;

    if (head) {
      await storeRun(host, (s) => s.saveGitHead(worker, scope.ids, head));

      if (scope.workspace)
        await actions.run(
          saveWorkspaceBranch(userId, scope.workspace.id, scope.workspace.worktreeId, head, scope.workspace.rootPath),
        );
    }

    const events =
      head?.branch && result.ok
        ? await actions.run(branchSwitchNotices(scope.ids, head.branch, result.threadGitStatus?.pullBranch))
        : [];

    return { ids: scope.ids, events };
  });

  if (!stored) return;

  for (const event of stored.events) {
    host.publishThread(
      event.threadId,
      create(ui.ThreadUpdateSchema, {
        change: { case: "event", value: { seq: event.seq, event: event.event } },
      }),
    );
  }

  for (const id of stored.ids) {
    if (head) {
      host.detectGitHub(id);
      await host.broadcastThread(id);
    }

    await host.pump(id);
  }
}

export async function reconcileCheckout(host: WorktreeHost, worker: string, command: Command) {
  const kind = command.kind;

  if (kind.case !== "switchThreadBranch" && kind.case !== "pullThreadOrigin") return;
  const connection = host.connection(worker);

  if (!connection?.isOpen) return;

  // A replay can only join an in-flight command, return its journal receipt, or fail before running Git.
  // Never send the original deadline again (the worker's clock may lag the gateway).
  kind.value.expiresAtMs = 1n;
  const result = await connection.sendCommand(kind, 120_000, command.commandId);
  let head: GitHeadValue | undefined;

  if (result.errorCode === "SWITCH_EXPIRED") {
    // A worker refusal leaves HEAD unknown. Transport failures still propagate for the next outbox retry.
    const probe = await connection.sendCommand(
      { case: "listGitRefs", value: { repoPath: kind.value.cwd, freshWorktrees: true } },
      30_000,
    );

    const refs = probe.ok ? probe.gitRefs : undefined;

    if (refs?.repoRoot === kind.value.expectedCheckout) {
      const current = refs.worktrees.find((entry) => entry.path === refs.repoRoot);

      if (refs.currentBranch) head = { branch: refs.currentBranch, detachedCommit: "" };
      else if (current?.detached) head = { branch: "", detachedCommit: current.headCommit };
    }
  }

  await finishCheckout(host, worker, result, head);
}
