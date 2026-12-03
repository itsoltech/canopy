import { create } from "@bufbuild/protobuf";
import { CommandResultSchema, CommandSchema, ui } from "@canopy/contracts";
import {
  GIT_BRANCH_SWITCH_CAPABILITY,
  GIT_BRANCH_STASH_CAPABILITY,
  WORKSPACE_BRANCH_SWITCH_CAPABILITY,
} from "@canopy/domain/release/protocol";
import type { CommandInit } from "../worker-link/index.ts";
import type { GatewayCore } from "../core/core.ts";
import { reserveCheckoutCommand } from "../store/checkout-commands.ts";
import { finishCheckout } from "./checkout-result.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { coreWorkerQuery, WorkerQueryError } from "../core/core-mentions.ts";
import {
  branchCheckoutPaths,
  lockBranchCheckout,
  lockBranchWorktree,
  type BranchCheckout,
} from "../store/thread-branches.ts";

export function branchSwitchReason(core: GatewayCore, workerId: string, stash = false, workspace = false) {
  const connection = core.link.connections.get(workerId);

  if (!connection?.isOpen) return "This computer is offline. Reconnect it to switch branches.";
  const capabilities = connection.hello.capabilities;

  if (
    !capabilities.includes(GIT_BRANCH_SWITCH_CAPABILITY) ||
    (stash && !capabilities.includes(GIT_BRANCH_STASH_CAPABILITY)) ||
    (workspace && !capabilities.includes(WORKSPACE_BRANCH_SWITCH_CAPABILITY))
  )
    return "Update this computer to switch branches.";

  return undefined;
}

export async function listCheckoutBranches(core: GatewayCore, worker: string, cwd: string) {
  const result = await coreWorkerQuery(
    core,
    worker,
    { case: "listGitRefs", value: { repoPath: cwd, branchesOnly: true } },
    30_000,
  );

  return create(ui.ListGitRefsResponseSchema, { supported: Boolean(result.gitRefs?.isRepo), refs: result.gitRefs });
}

type CheckoutTarget = BranchCheckout & { worker_id: string; cwd: string; workspaceRepo?: string };

type WorkspaceSelection = { id: string; worktreeId: string; rootPath: string };

export async function switchCheckoutBranch(
  core: GatewayCore,
  target: CheckoutTarget,
  request: Pick<ui.SwitchThreadBranchRequest, "branch" | "remote" | "stashChanges">,
  workspace?: WorkspaceSelection,
) {
  const reason = branchSwitchReason(core, target.worker_id, request.stashChanges, Boolean(workspace));

  if (reason) throw new InvalidError(reason);

  const result = await changeCheckout(
    core,
    target,
    (root) => ({
      case: "switchThreadBranch",
      value: {
        threadId: target.id ?? "",
        cwd: target.cwd,
        branch: request.branch,
        remote: request.remote,
        stashChanges: request.stashChanges,
        expiresAtMs: BigInt(Date.now() + 90_000),
        expectedCheckout: root,
        workspaceRepo: target.workspaceRepo ?? "",
      },
    }),
    workspace,
  );

  return result.branchSwitchWarning;
}

export function pullCheckoutOrigin(core: GatewayCore, target: CheckoutTarget) {
  return changeCheckout(core, target, (root) => ({
    case: "pullThreadOrigin",
    value: {
      threadId: target.id ?? "",
      cwd: target.cwd,
      expiresAtMs: BigInt(Date.now() + 90_000),
      expectedCheckout: root,
    },
  }));
}

/** A checkout a thread move is reading takes no branch change from Canopy until the move's decision. */
function changeCheckout(
  core: GatewayCore,
  target: CheckoutTarget,
  command: (root: string) => CommandInit,
  workspace?: WorkspaceSelection,
) {
  return core.threadTransfers.writes.admit(target.worker_id, target.cwd, () =>
    changeAdmittedCheckout(core, target, command, workspace),
  );
}

async function changeAdmittedCheckout(
  core: GatewayCore,
  target: CheckoutTarget,
  command: (root: string) => CommandInit,
  workspace?: WorkspaceSelection,
) {
  const actions = core[coreState].actions;
  const knownPaths = await actions.run(branchCheckoutPaths(target.worker_id));

  const rootResult = await coreWorkerQuery(
    core,
    target.worker_id,
    { case: "listGitRefs", value: { repoPath: target.cwd, worktreesOnly: true, branchesOnly: true, knownPaths } },
    30_000,
  );

  const root = rootResult.gitRefs?.repoRoot;

  if (!root) throw new InvalidError("This directory is not a git checkout.");

  const paths = [...new Set([root, target.cwd, ...(rootResult.gitRefs?.sameCheckoutPaths ?? [])])];
  const owner = core[coreState].options.userId;
  const kind = command(root);
  const mutation = create(CommandSchema, { commandId: Bun.randomUUIDv7(), kind });
  await actions.transaction(async () => {
    const ids = await actions.run(lockBranchCheckout(owner, target, paths));

    if (target.id && !ids.includes(target.id))
      throw new InvalidError("The working directory changed. Refresh the thread.");

    if (target.worktree_id)
      await actions.run(lockBranchWorktree(core[coreState].options.userId, target.worktree_id, target.cwd));

    await actions.run(
      reserveCheckoutCommand(target.worker_id, mutation, root, { owner, paths, ...(workspace && { workspace }) }, ids),
    );
  });

  // An explicit worker rejection ends the attempt. A lost ACK leaves the receipt for the outbox.
  const connection = core.link.connections.get(target.worker_id);

  if (!connection?.isOpen) {
    await finishCheckout(
      core,
      target.worker_id,
      create(CommandResultSchema, { commandId: mutation.commandId, errorCode: "WORKER_OFFLINE" }),
    );
    throw new InvalidError("Worker disconnected during checkout");
  }

  const result = await connection.sendCommand(kind, 120_000, mutation.commandId);
  await finishCheckout(core, target.worker_id, result);

  if (!result.ok) throw new WorkerQueryError(result.errorCode, result.errorMessage || result.errorCode);

  if (!result.switchedHead?.branch) throw new InvalidError("Could not read the current branch. Refresh and try again.");

  return result;
}
