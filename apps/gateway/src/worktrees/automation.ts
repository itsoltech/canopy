import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { providerOf } from "../store/instance-config.ts";
import type { AgentBusArgs } from "@canopy/domain";
import type { ThreadRow } from "../store/index.ts";
import { BusRefusal } from "../core/agent-bus-context.ts";
import { requireProjectAgentRoles } from "../project-agent-roles/settings.ts";
import { coreState, InvalidError, UnavailableError } from "../core/core-context.ts";
import { coreLog, coreRun } from "../core/core-broadcast.ts";
import type { GatewayCore } from "../core/core.ts";
import { WorkerQueryError } from "../core/core-mentions.ts";
import { corePrepareWorkspace } from "./core-worktrees.ts";
import { coreWorktreeScope } from "./core-worktrees.ts";
import { coreNameBranchLater } from "./branch-naming.ts";
import { splitId } from "@canopy/domain/computers";
import { refuseRemoteAutomation } from "./remote.ts";

export const automationModes = {
  checkout: ui.WorkspaceMode.CHECKOUT,
  new_worktree: ui.WorkspaceMode.NEW_WORKTREE,
  inherit_parent: ui.WorkspaceMode.INHERIT_PARENT,
  default: ui.WorkspaceMode.UNSPECIFIED,
};

export function automationMode(name: string): ui.WorkspaceMode {
  switch (name) {
    case "":
    case "default":
      return ui.WorkspaceMode.UNSPECIFIED;
    case "checkout":
      return ui.WorkspaceMode.CHECKOUT;
    case "new_worktree":
      return ui.WorkspaceMode.NEW_WORKTREE;
    case "inherit_parent":
      return ui.WorkspaceMode.INHERIT_PARENT;
    default:
      throw new InvalidError("unknown workspace_mode");
  }
}

export const UNSAFE_WORKTREE_DESTINATION =
  "This worktree overlaps the worker’s private secret storage. Choose another worktree.";

const WORKTREE_REFUSALS = new Map([
  ["GIT_TIMEOUT", "Git timed out while creating the worktree."],
  ["GIT_OUTPUT_LIMIT", "Git exceeded its output limit while creating the worktree."],
  ["GIT_BUSY", "Git is busy on the worker. Try creating the worktree again shortly."],
  ["GIT_UNAVAILABLE", "Git could not start on the worker. Check the Git installation."],
  ["WORKTREE_CHECKOUT_FAILED", "Git could not check out the worktree. Check the Git settings and filters."],
  ["WORKTREE_FAILED", "Git could not create the worktree."],
  ["WORKTREE_FILTER_UNSUPPORTED", "This checkout uses Git filters. Create the worktree manually."],
  ["WORKTREE_SPARSE_UNSUPPORTED", "Agent worktree creation does not support sparse checkout."],
  ["WORKTREE_UNSAFE", UNSAFE_WORKTREE_DESTINATION],
  ["BRANCH_EXISTS", "That branch already exists. Choose a new name or switch to its existing worktree by path."],
  ["BAD_BRANCH", "Choose a valid Git branch name."],
  ["BAD_REF", "The base ref is not a branch or commit in this repository."],
  ["NOT_A_REPOSITORY", "The workspace is not in a Git repository."],
]);

const CLEANUP_INCOMPLETE = " Canopy could not finish cleanup. Check the worktree and branch before retrying.";

const CHECKOUT_TIMEOUT_DETAIL =
  /^Git timed out after \d{1,10}(?:\.\d{1,3})? s while creating the worktree\. The limit was \d{1,10}(?:\.\d{1,3})? s\.$/;

export function createWorktreeRefusal(cause: unknown): string | undefined {
  if (cause instanceof WorkerQueryError) {
    // Before workers distinguished the limits, this code covered both.
    if (cause.code === "GIT_TIMEOUT" && cause.message === "git exceeded its time or output limit")
      return "Git exceeded its time or output limit while creating the worktree.";

    const cleanup = cause.message.endsWith(CLEANUP_INCOMPLETE) ? CLEANUP_INCOMPLETE : "";
    const detail = cause.message.slice(0, cause.message.length - cleanup.length);

    // Older workers can return raw Git output. Only accept the fixed message with numeric timing.
    if (cause.code === "GIT_TIMEOUT" && CHECKOUT_TIMEOUT_DETAIL.exec(detail)?.[0] === detail) return detail + cleanup;

    return (WORKTREE_REFUSALS.get(cause.code) ?? "Could not create a worktree.") + cleanup;
  }

  if (cause instanceof UnavailableError) return "The worker is offline. Reconnect it to create a worktree.";

  if (cause instanceof ConnectError) {
    if (cause.code === Code.DeadlineExceeded)
      return "The worker did not confirm worktree creation in time. Check the worktree and branch before retrying.";

    if (cause.code === Code.Unavailable)
      return "The worker connection was lost. Check the worktree and branch before retrying.";
  }

  return undefined;
}

/** Called only after bus authorization. An omitted option always inherits, even if the scoped default is new. */
export async function prepareSpawnWorkspace(core: GatewayCore, caller: ThreadRow, args: AgentBusArgs["spawn_thread"]) {
  if (caller.owner_user_id !== core[coreState].options.userId) throw new InvalidError("thread not found");

  if (
    (args.project_id && args.project_id !== caller.project_id) ||
    (args.workspace_id && args.workspace_id !== caller.workspace_id)
  )
    throw new BusRefusal("Use start_thread to start an independent thread in another project or on another worker.");
  let mode = automationModes[args.workspace_mode ?? "inherit_parent"];

  if (args.workspace_mode === "default") {
    const scope = await core.getWorktreeSettings(
      create(ui.GetWorktreeSettingsRequestSchema, {
        projectId: caller.project_id,
        workerId: caller.worker_id ?? "",
      }),
    );

    mode = scope.effective?.defaultMode ?? ui.WorkspaceMode.CHECKOUT;
  }

  const request = create(ui.CreateThreadRequestSchema, {
    parentThreadId: caller.id,
    projectId: caller.project_id,
    workspaceId: caller.workspace_id ?? "",
    provider: providerOf(caller.provider),
    workspaceMode: mode,
    baseRef: args.base_ref ?? "",
    title: args.title,
    initialMessage: args.prompt,
  });

  try {
    if (args.role) await requireProjectAgentRoles(core, caller.project_id);

    return await corePrepareWorkspace(core, request);
  } catch (cause) {
    const refusal = mode === ui.WorkspaceMode.NEW_WORKTREE && createWorktreeRefusal(cause);

    if (refusal) throw new BusRefusal(refusal);

    if (args.role && cause instanceof InvalidError) throw new BusRefusal(cause.message);
    throw cause;
  }
}

/** A schedule creates a main thread; its optional source supplies placement only, never provider history. */
export async function prepareScheduledWorkspace(
  core: GatewayCore,
  request: ui.CreateThreadRequest,
  userId: string,
  sourceId: string,
) {
  request = await inheritedWorkspace(core, request, userId, sourceId);

  return (await corePrepareWorkspace(core, request, undefined, request.clientRequestId || undefined)).request;
}

export async function inheritedWorkspace(
  core: GatewayCore,
  request: ui.CreateThreadRequest,
  userId: string,
  sourceId: string,
) {
  if (userId !== core[coreState].options.userId) throw new InvalidError("project not found");

  if (request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT) {
    if (splitId(sourceId).node) refuseRemoteAutomation("inherit_parent");
    const parent = await coreRun(core, (s) => s.thread(sourceId));

    if (
      parent.owner_user_id !== userId ||
      parent.project_id !== request.projectId ||
      parent.workspace_id !== request.workspaceId
    )
      throw new InvalidError("parent thread must belong to this project and workspace");
    request = create(ui.CreateThreadRequestSchema, {
      ...request,
      cwd: parent.cwd ?? "",
      worktreeId: parent.worktree_id ?? "",
      workspaceMode: parent.worktree_id ? ui.WorkspaceMode.EXISTING_WORKTREE : ui.WorkspaceMode.CHECKOUT,
    });
  }

  return request;
}

/** Only a newly created automation worktree gets a generated name; inherited worktrees keep theirs. */
export async function nameAutomationBranch(core: GatewayCore, thread: ThreadRow, prompt: string) {
  if (!thread.worktree_id || !thread.workspace_id || !thread.worker_id) return;

  try {
    const settings = (await coreWorktreeScope(core, thread.project_id, thread.worker_id)).effective;

    if (settings.branchNaming !== ui.BranchNaming.SEMANTIC) return;

    const worktree = await coreRun(core, (s) =>
      s.ownWorktree(thread.owner_user_id, thread.worktree_id!, thread.project_id, thread.workspace_id!),
    );

    coreNameBranchLater(core, thread, prompt, worktree);
  } catch {
    coreLog(core, `worktree ${thread.worktree_id}: semantic branch name unavailable; kept`);
  }
}
