import { boatAutoImage, cost, infrastructureName } from "@canopy/domain/pool-editor";
import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

const path = "/api/workers/pools";

export function automaticBoat(pool: ui.WorkerPool | undefined) {
  return pool?.driver === "boat" && pool.image === boatAutoImage;
}

export function poolInfrastructure(pool: ui.WorkerPool) {
  if (pool.driver === "boat") return automaticBoat(pool) ? "Boat · Automatic setup" : "Boat · Saved snapshot";

  return infrastructureName(pool.infrastructure || pool.driver);
}

export function supportsPools(methods: readonly string[] | undefined) {
  return [
    "ListWorkerPools",
    "SaveWorkerPoolPolicy",
    "PreviewPoolWorkspace",
    "RequestPoolWorker",
    "ManagePoolWorker",
  ].every((method) => methods?.includes(method));
}

export async function listPools(signal: AbortSignal) {
  return decode(ui.WorkerPoolsSnapshotSchema, await requestJson("GET", path, undefined, 15_000, signal));
}

export async function savePolicy(policy: ui.WorkerPoolPolicy) {
  return decode(
    ui.WorkerPoolsSnapshotSchema,
    await requestJson("PUT", path, encode(ui.WorkerPoolPolicySchema, policy)),
  );
}

export async function previewWorkspace(sourceWorkspaceId: string, includeChanges: boolean, signal: AbortSignal) {
  return decode(
    ui.PoolWorkspacePreviewSchema,
    await requestJson("POST", `${path}/preview`, { sourceWorkspaceId, includeChanges }, 130_000, signal),
  );
}

export async function requestWorker(request: ui.RequestPoolWorkerRequest) {
  return decode(
    ui.WorkerPoolLeaseSchema,
    await requestJson("POST", `${path}/request`, encode(ui.RequestPoolWorkerRequestSchema, request)),
  );
}

export type PoolAction = "stop" | "resume" | "cancel" | "delete";

export async function manageWorker(id: string, action: PoolAction) {
  return decode(ui.WorkerPoolLeaseSchema, await requestJson("POST", `${path}/manage`, { id, action }));
}

export { cost };

export const hourlyRate = (pool: ui.WorkerPool) =>
  pool.hourlyUsd ? `${cost(pool.hourlyUsd)}/h` : "No hourly estimate";

const states = new Map([
  ["queued", "Queued"],
  ["creating", "Creating worker…"],
  ["warming", "Preparing worker…"],
  ["warm", "On standby"],
  ["enrolling", "Connecting worker…"],
  ["copying", "Copying workspace…"],
  ["ready", "Ready"],
  ["recovering", "Transferring work back…"],
  ["stopping", "Stopping…"],
  ["stopped", "Stopped"],
  ["starting", "Resuming…"],
  ["deleting", "Deleting…"],
  ["deleted", "Deleted"],
  ["failed", "Failed"],
  ["missing", "Missing"],
]);

export const workerState = ({ state, gitHead }: ui.WorkerPoolLease) =>
  gitHead && state === "copying" ? "Cloning repository…" : (states.get(state) ?? state);

export const canCancel = (lease: ui.WorkerPoolLease) =>
  ["queued", "creating", "enrolling", "copying"].includes(lease.state);
