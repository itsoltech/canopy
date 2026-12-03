import { create } from "@bufbuild/protobuf";
import { ui, type Command, type CommandResult } from "@canopy/contracts";
import { coreBroadcastThread, coreRun } from "../core/core-broadcast.ts";
import { coreState } from "../core/core-context.ts";
import { coreWorkerQuery, WorkerQueryError } from "../core/core-mentions.ts";
import type { GatewayCore } from "../core/core.ts";
import { finishCheckoutCommand } from "../store/checkout-commands.ts";
import { branchSwitchNotices, saveWorkspaceBranch } from "../store/thread-branches.ts";
import type { GitHeadValue } from "../store/worktrees.ts";

/** With older workers a lost success has no journal receipt. Record only the HEAD actually observed. */
export async function finishCheckout(
  core: GatewayCore,
  worker: string,
  result: CommandResult,
  observedHead?: GitHeadValue,
) {
  const { actions, options } = core[coreState];
  const head = observedHead ?? result.switchedHead;

  const stored = await actions.transaction(async () => {
    const scope = await actions.run(finishCheckoutCommand(options.userId, worker, result));

    if (!scope) return;

    if (head) {
      await coreRun(core, (s) => s.saveGitHead(worker, scope.ids, head));

      if (scope.workspace)
        await actions.run(
          saveWorkspaceBranch(
            options.userId,
            scope.workspace.id,
            scope.workspace.worktreeId,
            head,
            scope.workspace.rootPath,
          ),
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
    core.hub.publishThread(
      event.threadId,
      create(ui.ThreadUpdateSchema, {
        change: { case: "event", value: { seq: event.seq, event: event.event } },
      }),
    );
  }

  for (const id of stored.ids) {
    if (head) {
      core.githubDetection.request(id);
      await coreBroadcastThread(core, id);
    }

    await core.pump(id);
  }
}

export async function reconcileCheckout(core: GatewayCore, worker: string, command: Command) {
  const kind = command.kind;

  if (kind.case !== "switchThreadBranch" && kind.case !== "pullThreadOrigin") return;
  const connection = core.link.connections.get(worker);

  if (!connection?.isOpen) return;

  // A replay can only join an in-flight command, return its journal receipt, or fail before running Git.
  // Never send the original deadline again (the worker's clock may lag the gateway).
  kind.value.expiresAtMs = 1n;
  const result = await connection.sendCommand(kind, 120_000, command.commandId);
  let head: GitHeadValue | undefined;

  if (result.errorCode === "SWITCH_EXPIRED") {
    const refs = (
      await coreWorkerQuery(
        core,
        worker,
        {
          case: "listGitRefs",
          value: { repoPath: kind.value.cwd, freshWorktrees: true },
        },
        30_000,
      ).catch((error) => {
        if (
          error instanceof WorkerQueryError &&
          ["CWD_NOT_FOUND", "CWD_NOT_DIRECTORY", "NOT_A_REPOSITORY"].includes(error.code)
        )
          return undefined;
        throw error;
      })
    )?.gitRefs;

    if (refs?.repoRoot === kind.value.expectedCheckout) {
      const current = refs.worktrees.find((entry) => entry.path === refs.repoRoot);

      if (refs.currentBranch) head = { branch: refs.currentBranch, detachedCommit: "" };
      else if (current?.detached) head = { branch: "", detachedCommit: current.headCommit };
    }
  }

  await finishCheckout(core, worker, result, head);
}
