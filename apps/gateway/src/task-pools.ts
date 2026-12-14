import type { ui } from "@canopy/contracts";
import { Invalid } from "./store/errors.ts";

/** Project-scoped model view. Neither leases nor infrastructure configuration belong in tool results. */
export function taskPools(pools: readonly ui.WorkerPool[], projectId: string) {
  return pools.flatMap((pool) => {
    if (pool.projectIds.length && !pool.projectIds.includes(projectId)) return [];

    return [
      {
        pool_id: pool.id,
        name: pool.name,
        provider: pool.provider,
        provider_instance: pool.profileId,
        hourly_usd: pool.hourlyUsd,
        ttl_minutes: pool.ttlMinutes,
        source: pool.policy?.automation?.source ?? "copy",
        branches: pool.policy?.automation?.branches ?? [],
        bot_approval: pool.policy?.automation?.botApproval ?? "legacy",
        max_task_usd: pool.policy?.automation?.maxTaskUsd ?? 0,
        monthly_usd: pool.policy?.monthlyUsd ?? 0,
      },
    ];
  });
}

export function requireTaskPool(pools: readonly ui.WorkerPool[], projectId: string, id: string) {
  const pool = taskPools(pools, projectId).find((entry) => entry.pool_id === id);

  if (!pool) throw new Invalid("This worker pool is unavailable for automation in this project.");

  const selected = pools.find((p) => p.id === id);

  return { ...pool, grantId: selected?.policy?.automation?.grantId ?? "" };
}
