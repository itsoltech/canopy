import { ui } from "@canopy/contracts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

const path = "/api/workers/pools";
const endpoint = path + "/configuration";

export function supportsConfiguration(methods: readonly string[] | undefined) {
  return [
    "GetPoolConfiguration",
    "SavePoolConfiguration",
    "CheckPoolConfiguration",
    "DeletePoolConfiguration",
    "TestPoolWorker",
  ].every((method) => methods?.includes(method));
}

function reference(pool: ui.WorkerPool) {
  return { poolId: pool.id, revision: pool.revision };
}

export async function getConfiguration(pool: ui.WorkerPool, signal: AbortSignal) {
  const config = decode(
    ui.PoolConfigurationSchema,
    await requestJson("POST", endpoint, reference(pool), 15_000, signal),
  );

  if (!config.pool?.policy || config.pool.id !== pool.id || config.revision !== pool.revision || !config.revision)
    throw new HttpError(409, "This pool changed. Reopen it and try again.");

  return config;
}

export async function saveConfiguration(config: ui.PoolConfiguration) {
  const body = encode(ui.PoolConfigurationSchema, config);

  return decode(ui.WorkerPoolsSnapshotSchema, await requestJson("PUT", endpoint, body));
}

export async function checkConfiguration(config: ui.PoolConfiguration, signal: AbortSignal) {
  const body = encode(ui.PoolConfigurationSchema, config);
  const result = await requestJson("POST", path + "/check", body, 40_000, signal);

  return decode(ui.PoolCheckResultSchema, result);
}

export async function deleteConfiguration(pool: ui.WorkerPool) {
  return decode(ui.WorkerPoolsSnapshotSchema, await requestJson("DELETE", endpoint, reference(pool)));
}

export async function testWorker(pool: ui.WorkerPool, clientRequestId: string) {
  const body = { ...reference(pool), clientRequestId, confirmed: true };

  return decode(ui.WorkerPoolLeaseSchema, await requestJson("POST", path + "/test", body));
}

export function configurationError(cause: unknown, fallback: string) {
  if (!(cause instanceof HttpError)) return "No response from the gateway. Check the connection and try again.";

  switch (cause.status) {
    case 403:
      return "Only the gateway owner can manage pools. Open Settings on the owner’s computer.";
    case 409:
      // The owner RPC maps only public, actionable pool errors to FailedPrecondition.
      return cause.message;
    case 404:
      return "Pool unavailable. Close this window and refresh the pool list.";
    case 426:
      return "Pool settings unavailable. Update Canopy on the gateway.";
    case 502:
    case 504:
      return "No response from the gateway. Check the pool list before trying again.";
    default:
      return fallback;
  }
}

export async function savePoolTailscale(revision: string, clientSecret: string, remove: boolean) {
  const body = { revision, clientSecret, remove };

  return decode(ui.WorkerPoolsSnapshotSchema, await requestJson("PUT", path + "/tailscale", body, 25_000));
}
