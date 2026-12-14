import type { ui } from "@canopy/contracts";
import { boatAutoImage, dockerHostLabel, fullRun, infrastructureFor } from "@canopy/domain/pool-editor";
import { useIsFocused } from "expo-router";
import { useSharedQuery } from "../../state/queries";
import { useQueryRefresh } from "../../state/query-refresh";
import { useSession } from "../../state/session";

const key = "ListWorkerPools";

export function isPoolProject(project: ui.Project | undefined) {
  return project?.kind === "project" && !project.nodeId && !project.archivedAt;
}

export function usePoolAccess(enabled = true) {
  const { client, active, online } = useSession();
  const focused = useIsFocused();
  const live = Boolean(client && active && online && focused && enabled);

  const capabilities = useSharedQuery(
    "GetClientCapabilities",
    (signal) => client!.api.getClientCapabilities({}, { signal }),
    live,
    30_000,
  );

  const methods = capabilities.data?.methods ?? [];

  return {
    live,
    supported: methods.includes("ListWorkerPools"),
    canPrepare: methods.includes("PreviewPoolWorkspace") && methods.includes("RequestPoolWorker"),
    canClone: methods.includes("PoolGit"),
    canManage: methods.includes("ManagePoolWorker"),
    canEditPolicy: methods.includes("SaveWorkerPoolPolicy"),
    canConfigure: ["GetPoolConfiguration", "SavePoolConfiguration", "CheckPoolConfiguration"].every((method) =>
      methods.includes(method),
    ),
    canDelete: methods.includes("DeletePoolConfiguration"),
    canTest: methods.includes("TestPoolWorker") && methods.includes("ManagePoolWorker"),
  };
}

export function useWorkerPools(project?: ui.Project, enabled = true, watch = false) {
  const { client, queries } = useSession();
  const access = usePoolAccess(enabled && (!project || isPoolProject(project)));
  const live = access.live && access.supported;

  const snapshot = useSharedQuery(
    key,
    (signal) => client!.api.listWorkerPools({}, { signal }),
    live,
    watch ? 0 : 30_000,
  );

  const pools = (snapshot.data?.pools ?? []).filter(
    (pool) => !project || !pool.projectIds.length || pool.projectIds.includes(project.id),
  );

  const leases = (snapshot.data?.leases ?? []).filter((row) => !project || row.projectId === project.id);

  // A test or a standby worker may also lock a project’s pool, without a project ID.
  const busy =
    snapshot.data?.leases.some((row) => !finished(row) && !["warm", "ready", "stopped"].includes(row.state)) ?? false;

  // Poll only while a worker changes state. A failed read requires an explicit retry.
  useQueryRefresh(key, 3_000, live && watch && busy && !snapshot.error);

  function received(lease: ui.WorkerPoolLease) {
    const current = queries.snapshot<ui.WorkerPoolsSnapshot>(key).data;

    if (current) {
      const previous = current.leases.find((row) => row.id === lease.id);

      if (!previous || previous.updatedMs <= lease.updatedMs) {
        const updated = previous ? { ...lease, costUsd: previous.costUsd } : lease;
        queries.set(key, { ...current, leases: [updated, ...current.leases.filter((row) => row.id !== lease.id)] });
      }
    }

    queries.invalidate(key);
  }

  return {
    ...access,
    live,
    pools,
    leases,
    received,
    saved: (next: ui.WorkerPoolsSnapshot) => {
      queries.set(key, next);
      queries.invalidate(key);
    },
    snapshot,
    canRequest: access.canPrepare && pools.some((pool) => pool.policy?.enabled),
    refresh: () => queries.invalidate(key),
  };
}

export type PoolCatalog = ReturnType<typeof useWorkerPools>;

export function finished(lease: ui.WorkerPoolLease) {
  return ["deleted", "failed", "missing"].includes(lease.state);
}

export function usd(amount: number) {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
}

export function automaticBoat(pool: ui.WorkerPool) {
  return pool.driver === "boat" && pool.image === boatAutoImage;
}

export const boatSetupCost =
  "Setup and the first worker use 2 starts and share one runtime limit. Boat may charge for extra starts outside the estimate.";

export function infrastructureName(pool: ui.WorkerPool) {
  if (pool.driver === "boat") return automaticBoat(pool) ? "Boat · Automatic setup" : "Boat · Saved snapshot";

  return infrastructureFor(pool.infrastructure || pool.driver)?.name ?? "External";
}

export function runEstimate(pool: ui.WorkerPool) {
  const minutes = pool.ttlMinutes.toLocaleString();

  if (!pool.hourlyUsd)
    return `No hourly estimate · ${minutes} min limit\nThe pool budget can’t limit provider fees. Check the provider’s rates.`;

  return `About ${usd(fullRun(pool))} for a full run (${minutes} min at ${usd(pool.hourlyUsd)} per hour).`;
}

export function dockerHostSummary(pool: ui.WorkerPool, workers?: ui.PoolDockerWorker[]) {
  return pool.driver === "docker" ? "Docker host · " + dockerHostLabel(pool, workers) : "";
}

export function hourlyEstimate(pool: ui.WorkerPool) {
  return pool.hourlyUsd ? `About ${usd(pool.hourlyUsd)} per hour` : "No hourly estimate";
}

export function poolSummary(pool: ui.WorkerPool) {
  const driver = infrastructureName(pool);
  const memory = pool.memoryMb % 1024 ? `${pool.memoryMb.toLocaleString()} MiB` : `${pool.memoryMb / 1024} GiB`;
  const provider = pool.provider === "codex" ? "Codex" : pool.provider === "claude" ? "Claude" : pool.provider;

  return [
    driver,
    pool.size,
    `${pool.cpus} CPU`,
    memory,
    pool.profileId ? `${provider} · ${pool.profileId}` : "No agent profile",
    hourlyEstimate(pool),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function limits(pool: ui.WorkerPool) {
  const policy = pool.policy;

  if (!policy?.enabled) return "Disabled";
  const idle = policy.lifecycle === "ephemeral" ? "Tries to return work before deletion" : "Stops";

  return `${idle} after ${policy.idleMinutes} min idle · ${pool.ttlMinutes.toLocaleString()} min runtime limit`;
}
