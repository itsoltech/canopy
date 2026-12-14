import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { InvalidError } from "../errors.ts";
import { previewPoolWorkspace } from "../workspace-copy/pool.ts";
import {
  activeActor,
  exceeds,
  grantActive,
  maximumRun,
  permitsActor,
  taskChanged,
  type TaskActor,
  type TaskGrant,
} from "./automation.ts";
import { inScope } from "./dispatch.ts";
import type { WorkerPools } from "./manager.ts";
import { automatedCheckout } from "./project-git.ts";
import { templateHash, type Lease } from "./store.ts";

export type Delegation = { grant: TaskGrant; actor: TaskActor; template: string; signal?: AbortSignal | undefined };

function matchesActor(row: Lease, actor: TaskActor) {
  return (
    row.automation_kind === actor.kind &&
    row.automation_id === actor.id &&
    (actor.branch === undefined || row.git_branch === actor.branch)
  );
}

/** Do not re-resolve a moving branch on redelivery. The durable reservation fixes the accepted commit. */
export async function requestTask(
  pools: WorkerPools,
  poolId: string,
  projectId: string,
  sourceWorkspaceId: string,
  signal: AbortSignal | undefined,
  clientRequestId: string,
  actor: TaskActor,
) {
  const { store, core } = pools;
  signal?.throwIfAborted();
  const { template: t, revision: poolRevision } = await pools.catalog.resolve(poolId);
  const policy = await store.policy(t);
  const a = policy.automation;
  const grantId = a?.grantId ?? "";

  if (
    !t.allowAutomation ||
    !policy.enabled ||
    !inScope(t, projectId) ||
    !permitsActor(a, actor) ||
    (actor.expectedGrant !== undefined && actor.expectedGrant !== grantId) ||
    !(await activeActor(store, actor, projectId))
  )
    throw taskChanged();

  if (actor.branch !== undefined && a?.source !== "ssh")
    throw new InvalidError("Choose an SSH pool to select a Git branch.");

  await store.checkSource(projectId, sourceWorkspaceId);
  const previous = await store.requested(clientRequestId);

  if (
    previous &&
    (!matchesActor(previous, actor) ||
      previous.pool_id !== poolId ||
      previous.project_id !== projectId ||
      previous.source_workspace_id !== sourceWorkspaceId ||
      previous.template_hash !== templateHash(t) ||
      previous.automation_grant !== grantId)
  )
    throw taskChanged();

  const maxTaskUsd = a?.maxTaskUsd ?? 0;

  if (
    !previous &&
    ((maxTaskUsd && exceeds(maximumRun(t), maxTaskUsd)) ||
      (policy.monthlyUsd && exceeds(maximumRun(t), policy.monthlyUsd)))
  )
    throw new InvalidError("The estimated cost of one run exceeds the worker pool budget.");

  let branch = previous?.git_branch ?? "";
  let gitHead = previous?.git_head ?? "";
  let revision = previous?.revision ?? "";

  if (!previous) {
    await actor.recheck?.();
    signal?.throwIfAborted();

    if (a?.source === "ssh") {
      const checkout = await automatedCheckout(store, projectId, a.branches, actor.branch, signal);
      branch = checkout.branch;
      gitHead = checkout.head;
      revision = checkout.revision;
    } else revision = (await previewPoolWorkspace(core, sourceWorkspaceId, false)).revision;
  }

  signal?.throwIfAborted();

  const input = create(ui.RequestPoolWorkerRequestSchema, {
    clientRequestId,
    poolId,
    poolRevision,
    projectId,
    sourceWorkspaceId,
    revision,
    gitHead,
  });

  const grant = { kind: actor.kind, id: actor.id, grantId, branch, maxTaskUsd };

  return pools.request(input, { grant, actor, template: templateHash(t), signal });
}

/** Run inside the final thread-creation transaction as well as after provisioning. */
export async function verifyTask(pools: WorkerPools, callId: string, workerId: string, actor: TaskActor) {
  const { store } = pools;
  const row = await store.requested(callId);

  if (
    !row ||
    !matchesActor(row, actor) ||
    row.worker_id !== workerId ||
    row.state !== "ready" ||
    !row.workspace_id ||
    !row.project_id ||
    !row.source_workspace_id ||
    Number(row.expires_ms) <= store.now()
  )
    throw taskChanged();
  const { template } = await pools.catalog.resolve(row.pool_id);

  if (
    row.template_hash !== templateHash(template) ||
    !(await grantActive(store, template, await store.policy(template), row))
  )
    throw taskChanged();
  await store.checkSource(row.project_id, row.source_workspace_id);
}
