import type { AgentBusArgs } from "@canopy/domain";
import { agentPoolOrigin } from "../store/agent-task-pool.ts";
import { AgentBusStore, GatewayStore, type CallSource, type ThreadRow } from "../store/index.ts";
import { canDelegateWithAgentRole } from "../store/thread-agent-role.ts";
import { threadSandbox } from "../store/thread-sandbox.ts";
import { requireTaskPool, taskPools } from "../task-pools.ts";
import { BusRefusal } from "./agent-bus-context.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { allocateTaskWorkspace } from "./task-pool-placement.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";
import { permissionChanges, withTurnPermissionMutation } from "./turn-permission-state.ts";

async function eligible(core: GatewayCore, caller: ThreadRow, turnId?: string) {
  const { options, actions } = core[coreState];

  return (
    caller.owner_user_id === options.userId &&
    caller.kind === "main" &&
    caller.depth === 0 &&
    !caller.started_by_bot &&
    !caller.memory_audience &&
    !caller.remote_parent_ref &&
    !caller.archived_at &&
    !caller.rewind_pending_id &&
    !caller.transfer_pending_id &&
    !caller.worktree_id &&
    caller.project_kind === "project" &&
    canDelegateWithAgentRole(caller.settings) &&
    !threadSandbox(caller) &&
    (await actions.run(agentPoolOrigin(caller, turnId)))
  );
}

export async function agentTaskPools(core: GatewayCore, caller: ThreadRow) {
  if (!(await eligible(core, caller))) return [];

  return taskPools(await core.workerPools.automationPools({ kind: "agent", id: caller.id }), caller.project_id);
}

export async function requirePoolOrigin(core: GatewayCore, source: CallSource, caller: ThreadRow, current: ThreadRow) {
  if (
    !source.turnId ||
    (source.expiresAt && source.expiresAt.getTime() <= Date.now()) ||
    current.project_id !== caller.project_id ||
    current.workspace_id !== caller.workspace_id ||
    current.worker_id !== caller.worker_id ||
    current.cwd !== caller.cwd ||
    !current.worker_id ||
    !core.link.connections.get(current.worker_id)?.isOpen ||
    !(await eligible(core, current, source.turnId))
  )
    throw new BusRefusal(
      "Use a private main thread in the project checkout with write access and a direct owner request or its self-schedule.",
    );
}

export async function prepareAgentPool(
  core: GatewayCore,
  source: CallSource,
  caller: ThreadRow,
  args: AgentBusArgs["start_thread"],
  poolId: string,
) {
  if (
    args.project ||
    args.worker ||
    args.workspace ||
    args.workspace_mode ||
    args.base_ref !== undefined ||
    args.provider ||
    args.permission_mode ||
    args.model ||
    args.effort ||
    args.service_tier
  )
    throw new BusRefusal(
      "With pool_id, omit other placement, provider and permission settings. The pool uses this project and its configured provider.",
    );
  const { options, actions } = core[coreState];

  const recheck = async () => {
    await requireThreadModule(core);
    await actions.run(AgentBusStore.use((store) => store.spawnPermission(source, caller)));
    const current = await actions.run(GatewayStore.use((store) => store.thread(caller.id)));
    await requirePoolOrigin(core, source, caller, current);

    // At enqueue we already hold the database lock and cannot wait for a live worker acknowledgement.
    if (permissionChanges(options.runtime).get(caller.id)?.turnId === source.turnId)
      throw new BusRefusal("The source permissions are changing. Try starting the thread again.");
  };

  await withTurnPermissionMutation(options.runtime, caller.id, () => actions.transaction(recheck));
  const actor = { kind: "agent" as const, id: caller.id, ...(args.git_branch && { branch: args.git_branch }) };
  const pool = requireTaskPool(await core.workerPools.automationPools(actor), caller.project_id, poolId);

  if (args.git_branch && (pool.source !== "ssh" || !pool.branches.includes(args.git_branch)))
    throw new BusRefusal("Use git_branch only with an SSH pool and an exact branch name from list_agents.");

  const { workspace, project } = await core.worktrees.ownWorkspace(caller.workspace_id ?? "");

  if (
    workspace.workerId !== caller.worker_id ||
    workspace.rootPath !== caller.cwd ||
    project.id !== caller.project_id ||
    project.archivedAt
  )
    throw new BusRefusal("Start a temporary worker from your project checkout.");

  const timeout = source.expiresAt ? Math.min(330_000, source.expiresAt.getTime() - Date.now()) : 330_000;

  if (timeout <= 0) throw new BusRefusal("This request expired.");

  const { placement, model } = await allocateTaskWorkspace(
    core,
    pool,
    workspace,
    source.callId,
    { ...actor, recheck },
    AbortSignal.timeout(timeout),
  );

  return { actor, placement, provider: `${pool.provider}/${pool.provider_instance}`, model };
}
