import { SqlClient } from "effect/sql";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { InvalidError } from "../../errors.ts";
import type { PoolStore } from "../store.ts";
import type { PoolTemplate } from "../driver.ts";
import { boatApi, BoatError, type Sandbox } from "./boat-api.ts";
import { boatDriver, find } from "./boat.ts";

export type Base = {
  generation: string;
  job_id: string;
  lease_id: string;
  sandbox_id: string;
  stop_id: string;
  build: string;
  state: "creating" | "ready" | "deleting";
  updated_ms: number;
};

export class BoatSetupError extends InvalidError {}

export function privateMachine(machine: Sandbox | undefined) {
  if (
    !machine ||
    machine.access !== "owner" ||
    (machine.visibility !== "private" && machine.visibility !== null) ||
    machine.holdsCreatorLogins !== false ||
    machine.monitoring === true ||
    machine.snapshots === false
  )
    throw new BoatSetupError("Boat didn’t confirm a private worker without inherited logins. Check the environment.");

  return machine;
}

// SQLite has one serving gateway. Serialise network operations across its managers,
// without holding a SQLite transaction open while a machine is being prepared.
const locks = new WeakMap<PoolStore["core"], Map<string, Promise<void>>>();

export async function withBaseLock<T>(store: PoolStore, id: string, work: () => Promise<T>) {
  const pools = locks.get(store.core) ?? new Map<string, Promise<void>>();
  locks.set(store.core, pools);
  const previous = pools.get(id);
  const { promise, resolve } = Promise.withResolvers<void>();
  pools.set(id, promise);

  try {
    await previous;

    return await work();
  } finally {
    resolve();

    if (pools.get(id) === promise) pools.delete(id);
  }
}

function build() {
  return [CANOPY_VERSION, process.env["CANOPY_BOAT_WORKER_VERSION"], process.env["CANOPY_BOAT_WORKER_SHA256"]].join(
    ":",
  );
}

export class BoatBase {
  readonly request;
  readonly driver;

  constructor(
    readonly store: PoolStore,
    readonly template: PoolTemplate,
    key: string,
    signal?: AbortSignal,
  ) {
    this.request = boatApi(key, signal);
    this.driver = boatDriver(template, key, this.request);
  }

  async current() {
    const { store, template } = this;

    const [base] = await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Base>`
        SELECT * FROM worker_pool_boat_bases WHERE owner_user_id=${store.owner} AND pool_id=${template.id}`,
      ),
    );

    if (base && base.generation !== template.generation) throw new InvalidError("The Boat configuration changed.");

    return base;
  }

  async claim(leaseId: string) {
    const { store, template } = this;

    if (!template.generation) throw new InvalidError("Save the Boat pool before starting a worker.");

    const [base] = await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Base>`
        INSERT INTO worker_pool_boat_bases (owner_user_id,pool_id,generation,job_id,lease_id,build,state,updated_ms)
        SELECT ${store.owner},${template.id},${template.generation},${crypto.randomUUID()},${leaseId},${build()},'creating',${store.now()}
        FROM worker_pool_leases l JOIN worker_pool_policies p ON l.pool_id=p.pool_id AND l.owner_user_id=p.owner_user_id
        WHERE l.id=${leaseId} AND l.owner_user_id=${store.owner} AND l.pool_id=${template.id}
          AND l.template_hash=p.template_hash AND l.state IN ('creating','warming')
        RETURNING *`,
      ),
    );

    if (!base) throw new InvalidError("Worker preparation was cancelled.");

    return base;
  }

  async update(base: Base, state: Base["state"], id = base.sandbox_id, stopId = base.stop_id) {
    const { store } = this;

    const [next] = await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Base>`
        UPDATE worker_pool_boat_bases SET state=${state},sandbox_id=${id},stop_id=${stopId},updated_ms=${store.now()}
        WHERE owner_user_id=${store.owner} AND job_id=${base.job_id} AND state=${base.state} RETURNING *`,
      ),
    );

    if (!next) throw new InvalidError("The Boat base changed. Try again.");

    return next;
  }

  async usable(base: Base) {
    if (base.state !== "ready" || !base.sandbox_id || base.build !== build()) return false;
    const machine = await find(this.request, base.job_id + ":" + base.sandbox_id);

    if (!machine || machine.dataExpiredAt) return false;
    privateMachine(machine);

    // A manual resume and second stop can add credentials or change the installed tools.
    if (machine.state !== "archived" || machine.stop?.status !== "completed" || machine.stop.id !== base.stop_id)
      throw new BoatSetupError("The Boat base was restarted outside Canopy. Remove it in Boat before retrying.");

    return machine.snapshotAvailable === true;
  }

  // An expired key cannot be used to retire the base before saving its replacement.
  // Never treat a different account's 404 as proof that the original base was removed.
  async retire(base: Base, replacement?: string) {
    try {
      await this.discard(base);
    } catch (error) {
      if (!replacement || !base.sandbox_id || !(error instanceof BoatError) || ![401, 403].includes(error.status))
        throw error;

      const next = new BoatBase(this.store, this.template, replacement);
      const current = await next.current();

      if (current?.job_id !== base.job_id) throw error;
      await next.discard(current, true);
    }
  }

  async discard(base: Base, requireVisible = false) {
    const { store } = this;
    const resource = base.sandbox_id ? base.job_id + ":" + base.sandbox_id : base.job_id;
    const machine = await find(this.request, resource);

    if (!machine && requireVisible) throw new InvalidError("The replacement key cannot see the original Boat base.");

    // Keep the label available after a crash or a lost create response.
    if (!machine && !base.sandbox_id && store.now() - Number(base.updated_ms) < 180_000)
      throw new InvalidError("Boat hasn’t confirmed whether the base was created. Retry in a few minutes.");

    if (machine) {
      if (machine.access !== "owner") throw new InvalidError("Boat didn’t confirm ownership of this base.");

      if (base.state !== "deleting") await this.update(base, "deleting", machine.id);
      await this.driver.destroy(base.job_id + ":" + machine.id);
    }

    await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`
      DELETE FROM worker_pool_boat_bases WHERE owner_user_id=${store.owner} AND job_id=${base.job_id}`,
      ),
    );
  }
}
