import { InvalidError } from "../../errors.ts";
import { grantActive, taskChanged } from "../automation.ts";
import { requirePoolConnection } from "../connection.ts";
import type { PoolDriver, PoolTemplate } from "../driver.ts";
import { templateHash, type PoolStore } from "../store.ts";
import { action, BoatError, info, isSandboxId } from "./boat-api.ts";
import { BoatBase, BoatSetupError, privateMachine, withBaseLock } from "./boat-base.ts";
import { bootstrapBoat, checkBoatBootstrap } from "./boat-bootstrap.ts";
import { checkBoatLimits } from "./boat-limits.ts";
import { connectBoat } from "./boat-tailscale.ts";
import { boatDriver, find, jobLabel, launchOptions, ready } from "./boat.ts";
import { poolJobId } from "./enrollment.ts";

type Bootstrap = { check: typeof checkBoatBootstrap; install: typeof bootstrapBoat };

const initial = "boat-preparing";
const prefix = "boat-fork:";

function pending(resource: string) {
  return resource.startsWith(prefix);
}

function target(resource: string) {
  return pending(resource) ? poolJobId(resource.split(":")[1] ?? "") : resource;
}

// Recheck authorization and the remaining lease before either potentially billable start.
// Base and fork run sequentially inside the original reservation.
async function remaining(base: BoatBase, id: string) {
  const { store, template } = base;
  const row = await store.get(id);
  const policy = await store.policy(template);

  if (
    row.pool_id !== template.id ||
    row.template_hash !== templateHash(template) ||
    !["creating", "warming"].includes(row.state) ||
    (!policy.enabled && !row.trial_request_id) ||
    !(await grantActive(store, template, policy, row))
  )
    throw taskChanged();

  const seconds = Math.floor((Number(row.expires_ms) - store.now()) / 1000);

  if (seconds < 30)
    throw new BoatSetupError("Boat preparation used the available time. Increase the runtime limit and retry.");

  return Math.min(seconds, template.ttlMinutes * 60);
}

async function startBase(base: BoatBase, leaseId: string, bootstrap: Bootstrap, signal?: AbortSignal) {
  const { request, template, driver } = base;
  await checkBoatLimits(request, template, 2);
  await bootstrap.check();
  const ttlSeconds = Math.min(600, await remaining(base, leaseId));
  signal?.throwIfAborted();

  const claim = await base.claim(leaseId);
  const job = claim.job_id;

  const { sandbox } = await request("sandboxes", info, {
    method: "POST",
    headers: { "Idempotency-Key": job },
    body: {
      ...launchOptions(template),
      ttlSeconds,
      name: "canopy-base-" + job,
      labels: { [jobLabel]: job },
      visibility: "private",
      monitoring: false,
      snapshots: true,
    },
    timeoutMs: 60_000,
  });

  const row = await base.update(claim, "creating", sandbox.id);
  const resource = job + ":" + sandbox.id;
  await ready(request, template, resource, false, ttlSeconds);
  privateMachine(await find(request, resource));
  signal?.throwIfAborted();
  await bootstrap.install(request, sandbox.id, template, signal);
  signal?.throwIfAborted();
  await driver.stop(resource);

  const stopped = privateMachine(await find(request, resource));

  if (
    stopped.state !== "archived" ||
    !stopped.snapshotAvailable ||
    stopped.dataExpiredAt ||
    stopped.stop?.status !== "completed" ||
    !stopped.stop.id
  )
    throw new BoatSetupError("Boat didn’t save the prepared disk. Check snapshot support and try again.");

  await base.update(row, "ready", sandbox.id, stopped.stop.id);

  return sandbox.id;
}

async function prepare(base: BoatBase, id: string, bootstrap: Bootstrap, signal?: AbortSignal) {
  const current = await base.current();

  if (current) {
    if (await base.usable(current)) return current.sandbox_id;

    // A restart while configuring a base leaves an untrusted, possibly incomplete disk.
    // It may be deleted, never resumed or handed to another lease.
    await base.discard(current);

    if (current.state !== "ready" && current.lease_id === id)
      throw new BoatSetupError("Boat preparation was interrupted. Request a worker again.");
  }

  return startBase(base, id, bootstrap, signal);
}

async function fork(base: BoatBase, id: string, reservation: string) {
  const { request, template, store } = base;

  if (template.tailscale) requirePoolConnection(store, template);
  const [, job, source, ttl] = reservation.split(":");
  let ttlSeconds = Number(ttl);

  if (
    !pending(reservation) ||
    !source ||
    !isSandboxId(source) ||
    poolJobId(id) !== job ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > template.ttlMinutes * 60
  )
    throw new Error("Invalid Boat fork reservation.");

  let machineId = (await find(request, job))?.id;

  if (!machineId) {
    const current = await base.current();

    if (!current || current.sandbox_id !== source || !(await base.usable(current)))
      throw new BoatSetupError("The Boat base is unavailable. Request a worker again.");

    await checkBoatLimits(request, template, 1, ttlSeconds);

    // A restart may consume part of the reservation. A changed TTL on an already
    // accepted idempotency key returns 409, reconciled by the original job label below.
    ttlSeconds = Math.min(ttlSeconds, await remaining(base, id));

    const started = await request("sandboxes/" + source + "/fork", action, {
      method: "POST",
      headers: { "Idempotency-Key": job },
      body: { ...launchOptions(template), ttlSeconds, labels: { [jobLabel]: job }, monitoring: false },
      timeoutMs: 60_000,
    }).catch(async (error) => {
      if (error instanceof BoatError && error.status < 500 && error.status !== 409) throw error;
      const found = await find(request, job);

      if (!found) throw error;

      return found;
    });

    machineId = started.id;
  }

  const resource = job + ":" + machineId;
  await ready(request, template, resource, false, ttlSeconds);
  privateMachine(await find(request, resource));
  await remaining(base, id);

  return resource;
}

async function checked<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InvalidError) throw new BoatSetupError(error.message);

    if (error instanceof BoatError && error.status === 402)
      throw new BoatSetupError("Boat declined the start. Check your plan and billing in Boat.");

    if (error instanceof BoatError && error.status === 403)
      throw new BoatSetupError("Boat denied access. Check the key’s sandbox, fork and command permissions.");
    throw new BoatSetupError("Canopy couldn’t prepare the Boat worker. Check the base, account limits and API key.");
  }
}

export function automaticBoatDriver(
  store: PoolStore,
  template: PoolTemplate,
  key: string,
  bootstrap: Bootstrap = { check: checkBoatBootstrap, install: bootstrapBoat },
  signal?: AbortSignal,
): PoolDriver {
  const base = new BoatBase(store, template, key, signal);
  const { request } = base;

  const driver = template.tailscale
    ? boatDriver(template, key, request, (resource, resume) =>
        checked(() => connectBoat(base, resource, resume, signal)),
      )
    : base.driver;

  return {
    ...driver,
    withSignal: (next) => automaticBoatDriver(store, template, key, bootstrap, next),
    async probe() {
      const message = await checkBoatLimits(request, template, 2);

      await bootstrap.check();

      return message;
    },
    reservation: {
      initial,
      pending,
      reserve: (id) =>
        withBaseLock(store, template.id, () =>
          checked(async () => {
            signal?.throwIfAborted();

            if (template.tailscale) requirePoolConnection(store, template);

            const source = await prepare(base, poolJobId(id), bootstrap, signal);
            const seconds = await remaining(base, id);

            return prefix + id + ":" + source + ":" + seconds;
          }),
        ),
    },
    create: (id, reservation) => checked(() => fork(base, id, reservation ?? "")),
    inspect: (resource) => driver.inspect(target(resource)),
    destroy: (resource) => driver.destroy(target(resource)),
    async cleanupPreparation(id) {
      await withBaseLock(store, template.id, async () => {
        const current = await base.current();

        if (current && current.state !== "ready" && current.lease_id === id) await base.discard(current);
      });
    },
    async start(resource) {
      if (template.tailscale) requirePoolConnection(store, template);

      if ((await driver.inspect(resource)) === "stopped") await checkBoatLimits(request, template, 1);
      await driver.start(resource);
    },
  };
}
