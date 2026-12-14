import type { TaskActor } from "../worker-pools/automation.ts";
import type { ui } from "@canopy/contracts";
import { Invalid } from "../store/errors.ts";
import type { requireTaskPool } from "../task-pools.ts";
import { coreSpawnInstances } from "./core-models.ts";
import type { GatewayCore } from "./core.ts";

/** Both callers admit the tool on its source before waiting outside the database transaction. */
export async function allocateTaskWorkspace(
  core: GatewayCore,
  pool: ReturnType<typeof requireTaskPool>,
  source: ui.Workspace,
  callId: string,
  actor: TaskActor,
  signal?: AbortSignal,
) {
  const lease = await core.workerPools.allocateForTask(pool.pool_id, source.projectId, source.id, signal, callId, {
    ...actor,
    expectedGrant: pool.grantId,
  });

  if (
    lease.state !== "ready" ||
    !lease.workerId ||
    !lease.workspaceId ||
    lease.poolId !== pool.pool_id ||
    lease.projectId !== source.projectId ||
    lease.sourceWorkspaceId !== source.id ||
    lease.includeChanges
  )
    throw new Invalid("The pool worker did not prepare the requested checkout.");
  const placement = await core.worktrees.ownWorkspace(lease.workspaceId);

  if (
    placement.project.id !== source.projectId ||
    placement.worker.id !== lease.workerId ||
    placement.project.archivedAt
  )
    throw new Invalid("The pool workspace is no longer available.");
  const instances = await coreSpawnInstances(core, lease.workerId);

  const instance = instances?.find(
    (i) => i.available && i.harness === pool.provider && i.id === pool.provider_instance,
  );

  if (!instance) throw new Invalid("The pool worker’s provider is unavailable.");
  const models = instance.models?.filter((m) => !m.hidden);
  const model = models?.find((m) => m.isDefault) ?? models?.[0];

  return { placement, model: model?.id ?? "" };
}
