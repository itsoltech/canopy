import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { ResearchNode, ResearchPoolPlan } from "@canopy/domain/autoresearch";
import { WorkerQueryError } from "../errors.ts";
import { exceeds, maximumRun } from "../worker-pools/automation.ts";
import { requireAdapter } from "../worker-pools/configuration-input.ts";
import { checkProfile, inScope } from "../worker-pools/dispatch.ts";
import { validateDockerHost } from "../worker-pools/docker-host.ts";
import { matchesLease, needsFiles, researchPoolRevision, supportsResearch } from "../worker-pools/research.ts";
import { templateHash, type Lease } from "../worker-pools/store.ts";
import { previewPoolWorkspace } from "../workspace-copy/pool.ts";
import { applyLimits } from "./autoresearch-limits.ts";
import { trackPool } from "./autoresearch-pool-release.ts";
import { researchStep, type ResearchState } from "./autoresearch-state.ts";
import { requireResearchPlacement } from "./autoresearch-target.ts";
import { InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

export { releasePools } from "./autoresearch-pool-release.ts";

const changed = () => new InvalidError("The worker pool or experiment changed. Validate the setup again.");

async function review(core: GatewayCore, state: ResearchState, commit: string) {
  const { config } = state.run;
  const pool = config.fleet?.pool;

  if (!pool || state.scratch || config.mode !== "measure" || config.scenarioPath || !commit)
    throw new InvalidError("Choose a project and validate the experiment before requesting a worker pool.");

  const { store, catalog } = core.workerPools;
  const { projectId, workspaceId } = config;
  const { poolId, count, maxCostUsd } = pool;
  const { template, access, revision: poolRevision } = await catalog.resolve(poolId);
  const policy = await store.policy(template);

  if (!policy.enabled || policy.revision !== poolRevision || !inScope(template, projectId))
    throw new InvalidError("Choose an enabled pool that allows this project.");

  const selected = config.fleet!.workspaceIds;

  const held = selected.length
    ? (await store.active()).filter((r) => r.pool_id === poolId && r.workspace_id && selected.includes(r.workspace_id))
        .length
    : 0;

  if (count + held > policy.maxRunning)
    throw new InvalidError("Choose fewer workers or increase the number of slots in the pool.");

  const estimatedUsd = maximumRun(template) * count;

  if (exceeds(estimatedUsd, maxCostUsd) || (policy.monthlyUsd && exceeds(estimatedUsd, policy.monthlyUsd)))
    throw new InvalidError("The pool budget must cover one full run for every requested worker.");

  await store.checkSource(projectId, workspaceId);
  requireAdapter(access);
  await validateDockerHost(store, access);
  await checkProfile(store, template);
  const revision = researchPoolRevision(templateHash(template), policy, pool, workspaceId, commit);
  const plan = { poolId, count, maxCostUsd, name: template.name, revision, estimatedUsd };

  return { plan, poolRevision };
}

async function snapshot(core: GatewayCore, workspaceId: string, commit: string) {
  try {
    const preview = await previewPoolWorkspace(core, workspaceId, false);

    if (preview.head !== commit)
      throw new InvalidError("Check out the experiment commit on the primary worker and validate again.");

    return preview.revision;
  } catch (error) {
    if (!(error instanceof WorkerQueryError)) throw error;

    throw new InvalidError(
      "The primary worker couldn’t prepare a committed Git snapshot. Check the project and worker.",
    );
  }
}

export async function validatePool(
  core: GatewayCore,
  state: ResearchState,
  revision: string,
): Promise<ResearchPoolPlan> {
  const { plan } = await review(core, state, revision);
  await snapshot(core, state.run.config.workspaceId, revision);

  return plan;
}

async function verified(core: GatewayCore, state: ResearchState) {
  const { config, revision } = state.run;
  const saved = config.fleet?.pool;

  if (!saved?.revision || config.validatedRevision !== revision) throw changed();
  const { plan, poolRevision } = await review(core, state, revision);

  if (plan.revision !== saved.revision || plan.estimatedUsd !== saved.estimatedUsd || plan.name !== saved.name)
    throw changed();

  return poolRevision;
}

export async function verifyPool(core: GatewayCore, state: ResearchState): Promise<void> {
  if (!state.run.config.fleet?.pool) return;
  await verified(core, state);
  await snapshot(core, state.run.config.workspaceId, state.run.revision);
}

// The preview is worker I/O. Only enter the write transaction afterwards, then check
// the persisted owner request and enqueue the entire fleet before releasing the lock.
async function reserve(core: GatewayCore, state: ResearchState, ids: readonly string[]) {
  const { id, revision, config } = state.run;
  const { projectId, workspaceId } = config;
  const pools = core.workerPools;
  const digest = await snapshot(core, workspaceId, revision);

  await pools.store.actions.transaction(async () => {
    const { state: current } = await researchStep(core, id);
    const pool = current.run.config.fleet?.pool;

    if (current.run.status !== "running" || applyLimits(current, Date.now()).run.status !== "running") return;

    if (
      !pool ||
      pool.count !== ids.length ||
      current.run.revision !== revision ||
      current.run.config.projectId !== projectId ||
      current.run.config.workspaceId !== workspaceId ||
      !ids.every((key, index) => current.poolRequests?.[index] === key)
    )
      throw changed();

    await requireThreadModule(core);
    await requireResearchPlacement(core, current);
    const poolRevision = await verified(core, current);

    for (const clientRequestId of ids) {
      await pools.request(
        create(ui.RequestPoolWorkerRequestSchema, {
          clientRequestId,
          projectId,
          sourceWorkspaceId: workspaceId,
          poolId: pool.poolId,
          revision: digest,
          poolRevision,
          includeChanges: false,
        }),
      );
    }

    pools.store.actions.defer(() => trackPool(core, id));
  });
}

async function nodeFor(
  core: GatewayCore,
  state: ResearchState,
  row: Lease,
  index: number,
  costUsd: number,
): Promise<ResearchNode> {
  const { store } = core.workerPools;
  const fleet = state.run.config.fleet!;

  if (!matchesLease(state.run.config, state.poolRequests, row)) throw changed();

  const node: ResearchNode = {
    workerId: "",
    workspaceId: "",
    name: fleet.pool!.name + " · " + (index + 1),
    status: "waiting",
    completed: 0,
    transferredBytes: 0,
    reusedBytes: 0,
    pool: true,
    leaseId: row.id,
    costUsd,
  };

  if (["queued", "creating", "enrolling", "copying"].includes(row.state)) return node;

  const { worker_id: workerId, workspace_id: workspaceId } = row;

  if (row.state !== "ready" || !workerId || !workspaceId || Number(row.expires_ms) <= store.now())
    throw new InvalidError(row.error || "A pool worker is no longer available. Check the pool and start another run.");

  const { worker, project } = await core.worktrees.ownWorkspace(workspaceId);

  if (
    worker.id !== workerId ||
    !worker.owned ||
    worker.revokedAt ||
    project.archivedAt ||
    project.id !== row.project_id
  )
    throw new InvalidError("The pool workspace is no longer available. Check the worker and project.");

  const link = core.link.connections.get(workerId);

  if (link?.isOpen && !supportsResearch(link.hello.capabilities, needsFiles(fleet)))
    throw new InvalidError("Update the pool worker and enable Full access to run the evaluator.");

  return { ...node, workerId, workspaceId, name: worker.name, status: link?.isOpen ? "ready" : "offline" };
}

export async function ensurePool(core: GatewayCore, state: ResearchState): Promise<readonly ResearchNode[]> {
  const pool = state.run.config.fleet?.pool;

  if (!pool) return [];
  const ids = state.poolRequests;

  if (!ids || ids.length !== pool.count || new Set(ids).size !== ids.length) throw changed();
  const { store } = core.workerPools;
  const lookup = () => Promise.all(ids.map((id) => store.requested(id)));
  let rows = await lookup();

  if (rows.some((row) => !row)) {
    await reserve(core, state, ids);
    rows = await lookup();

    if (rows.some((row) => !row)) return [];
  }

  const costs = new Map((await store.costs()).map((entry) => [entry.id, entry]));
  const result: ResearchNode[] = [];
  let spent = 0;

  for (const row of rows) {
    if (!row) throw changed();
    const cost = costs.get(row.id);
    const total = Number(cost?.total ?? 0);
    spent += total + Number(cost?.reserved ?? 0);

    if (exceeds(spent, pool.maxCostUsd))
      throw new InvalidError("The estimated cost of the pool workers exceeds the approved budget.");
    result.push(await nodeFor(core, state, row, result.length, total));
  }

  return result;
}
