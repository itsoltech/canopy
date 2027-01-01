import type { ResearchNode } from "@canopy/domain/autoresearch";
import { updateResearch } from "../store/autoresearch.ts";
import { poolActivity } from "../worker-pools/activity.ts";
import { matchesLease, poolRuns } from "../worker-pools/research.ts";
import { templateHash, type Lease } from "../worker-pools/store.ts";
import { researchStep } from "./autoresearch-state.ts";
import { coreLog } from "./core-broadcast.ts";
import { InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

// Rebuild the candidate list once after a restart. Subsequent ticks only look up
// these run IDs. Authority to release a lease always comes from a fresh SQLite read.
const tracked = new WeakMap<GatewayCore, { loaded: boolean; ids: Set<string> }>();

function tracking(core: GatewayCore) {
  const existing = tracked.get(core);

  if (existing) return existing;
  const entry = { loaded: false, ids: new Set<string>() };
  tracked.set(core, entry);

  return entry;
}

export function trackPool(core: GatewayCore, id: string) {
  tracking(core).ids.add(id.toLowerCase());
}

// Prepared workspaces must go through the ordinary idle policy, including Git recovery
// and checks for other work. Only a request that never reached ready may be cancelled.
async function release(core: GatewayCore, lease: Lease) {
  const pools = core.workerPools;

  if (["queued", "creating", "enrolling", "copying"].includes(lease.state)) {
    await pools.manage(lease.id, "cancel");

    return true;
  }

  if (lease.state !== "ready") return true;

  if (!lease.worker_id || (await poolActivity(core, lease.worker_id)).busy) return false;
  const { template } = await pools.catalog.resolve(lease.pool_id);

  if (templateHash(template) !== lease.template_hash) return false;
  const policy = await pools.store.policy(template);
  await pools.store.move(lease, policy.enabled && policy.lifecycle === "ephemeral" ? "recovering" : "stopping");

  return true;
}

async function releaseRun(core: GatewayCore, id: string) {
  const { store } = core.workerPools;
  const { row, state } = await researchStep(core, id);
  const { run, poolRequests } = state;
  const { infrastructure } = run;

  if (row.status === "running" || row.status === "paused") return false;

  if (!poolRequests?.length) return true;
  const pending: string[] = [];
  const released = new Map<string, Lease>();

  for (const request of poolRequests) {
    const lease = await store.requested(request);

    if (!lease || !matchesLease(run.config, poolRequests, lease)) continue;

    if (await release(core, lease)) released.set(lease.id, lease);
    else pending.push(request);
  }

  if (pending.length === poolRequests.length) return false;
  const costs = new Map((await store.costs()).map((entry) => [entry.id, Number(entry.total)]));

  const nodes = infrastructure?.nodes.map((node): ResearchNode => {
    const lease = node.leaseId && released.get(node.leaseId);

    if (!lease) return node;
    const failed = lease.state === "failed" || lease.state === "missing";

    return { ...node, status: failed ? "failed" : "released", costUsd: costs.get(lease.id) ?? node.costUsd ?? 0 };
  });

  // Drop the binding in the same commit as the lease transition. A later manual
  // resume belongs to the owner and must never be stopped by this finished run.
  const next = {
    ...state,
    poolRequests: pending.length ? pending : undefined,
    run: { ...run, ...(nodes && infrastructure && { infrastructure: { ...infrastructure, nodes } }) },
  };

  const updated = await store.actions.run(updateResearch(store.owner, { ...row, stateJson: JSON.stringify(next) }));

  if (!updated) throw new InvalidError("The research run changed. Retry pool cleanup.");

  return pending.length === 0;
}

export async function releasePools(core: GatewayCore): Promise<void> {
  const { store } = core.workerPools;
  const active = tracking(core);

  if (active.loaded && !active.ids.size) return;
  const runs = await poolRuns(store, active.loaded ? [...active.ids] : undefined);

  if (!active.loaded) {
    for (const { id } of runs) active.ids.add(id);
    active.loaded = true;
  }

  for (const { id, status } of runs) {
    if (status === "running" || status === "paused") continue;

    try {
      if (await store.actions.transaction(() => releaseRun(core, id))) active.ids.delete(id);
    } catch {
      coreLog(core, "Couldn’t release the worker pool for research run " + id + ". Retrying.");
    }
  }
}
