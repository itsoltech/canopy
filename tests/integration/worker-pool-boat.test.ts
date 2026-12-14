import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { automaticBoatDriver } from "../../apps/gateway/src/worker-pools/drivers/boat-auto.ts";
import { boatDriver } from "../../apps/gateway/src/worker-pools/drivers/boat.ts";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { Boat } from "./support/boat.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const poolId = "build";
const image = "canopy:auto";

async function draft({ api }: ScriptedTestGateway, apiKey: string) {
  const { proxy } = await api.saveProxy({
    name: "Pool endpoint",
    kind: "openai",
    baseUrl: "https://pool.example.test",
    secret: "fixture",
  });

  await api.saveProviderInstance({
    harness: Provider.CODEX,
    id: "agent",
    create: true,
    label: "Assigned",
    kind: ProviderProfileKind.CLIPROXYAPI,
    proxyId: proxy!.id,
  });

  return create(ui.PoolConfigurationSchema, {
    infrastructure: "boat",
    gatewayUrl: "https://gateway.example.test",
    credentials: { apiKey },
    pool: {
      id: poolId,
      name: "Build",
      driver: "boat",
      image,
      size: "small",
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes: 60,
      hourlyUsd: 0.018,
      provider: "codex",
      profileId: "agent",
      policy: { poolId, maxRunning: 1, monthlyUsd: 1, idleMinutes: 10, retentionDays: 2, lifecycle: "suspend" },
    },
  });
}

function fixture(gw: ScriptedTestGateway, boat: Boat) {
  const preparation = { checks: 0, installed: new Array<string>(), fail: false, pause: false };
  const clock = { now: Date.now() };

  // The RPC fixture has no periodic sweep. Tick the real manager against the same SQLite file.
  const pools: WorkerPools = new WorkerPools(
    gw.core,
    [],
    (template, access) => {
      const key = access?.credentials["apiKey"];

      if (!key || template.driver !== "boat") throw new Error("Missing managed Boat configuration");

      if (template.image !== image) return boatDriver(template, key);

      return automaticBoatDriver(pools.store, template, key, {
        async check() {
          preparation.checks++;
        },
        async install(_, id, selected, signal) {
          if (boat.machines.get(id)?.state !== "ready" || selected.provider !== "codex")
            throw new Error("Invalid preparation target");
          preparation.installed.push(id);
          clock.now += 89_000;

          if (preparation.fail) throw new Error("Installation failed");

          if (preparation.pause && signal && !signal.aborted)
            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
        },
      });
    },
    () => clock.now,
  );

  async function source() {
    const [row] = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ sandbox_id: string; job_id: string; state: string; generation: string }>`
        SELECT sandbox_id,job_id,state,generation FROM worker_pool_boat_bases
        WHERE owner_user_id=${gw.userId} AND pool_id=${poolId}`,
      ),
    );

    return row;
  }

  async function trial(revision: string, expected = "deleted") {
    const request = create(ui.TestPoolWorkerRequestSchema, {
      poolId,
      revision,
      clientRequestId: Bun.randomUUIDv7(),
      confirmed: true,
    });

    const lease = await pools.test(request);
    await finish(lease.id, expected);

    return lease.id;
  }

  async function finish(id: string, expected: string) {
    let waited = false;

    const final = await eventually(
      async () => {
        await pools.tick();
        const row = await pools.store.get(id);

        // Let the provider's ambiguous-create cleanup window expire after a failed start.
        if (row.state === "deleting" && row.error && !waited) {
          waited = true;
          clock.now += 181_000;
        }

        return row;
      },
      (row) => ["deleted", "failed"].includes(row.state),
      10000,
    );

    expect(boat.unexpected).toEqual([]);
    expect(final.state).toBe(expected);

    if (expected === "deleted") {
      expect(final.error).toBe("");
      expect(final.worker_id).toBeTruthy();
      expect(await pools.store.archived(final.worker_id!)).toBe(true);
    }

    return final;
  }

  return { boat, pools, preparation, clock, source, trial, finish, api: gw.api };
}

async function withBoat<T>(gw: ScriptedTestGateway, boat: Boat, run: (f: ReturnType<typeof fixture>) => Promise<T>) {
  const f = fixture(gw, boat);
  const restore = boat.intercept(gw);

  try {
    const result = await run(f);
    expect(f.boat.unexpected).toEqual([]);

    return result;
  } finally {
    try {
      await f.pools.stop();
    } finally {
      restore();
      await gw.close();
    }
  }
}

async function scenario(run: (f: ReturnType<typeof fixture>, input: ui.PoolConfiguration) => Promise<void>) {
  const gw = await startScriptedSqliteTestGateway();

  return withBoat(gw, new Boat(), async (f) => run(f, await draft(gw, f.boat.key)));
}

test("automatic Boat checks verify trial time and both starts without creating or billing a machine", async () => {
  await scenario(async ({ api, boat, pools, preparation }, input) => {
    expect((await api.listWorkerPools({})).adapters).toContain("boat-fork");
    const setup = { ...input, pool: { ...input.pool!, runSetup: true } };
    expect(await failure(api.savePoolConfiguration(setup))).toContain("setup script");
    const { limits } = boat;
    limits.starts.day.remaining = 1;
    expect(await failure(pools.check(input))).toContain("too few included starts");
    limits.starts.day.remaining = 2;
    limits.nextStartDollars = 0.03;
    expect(await failure(pools.check(input))).toContain("costs extra");
    limits.nextStartDollars = 0;
    const tooLong = { ...input, pool: { ...input.pool!, ttlMinutes: 121 } };
    expect(await failure(pools.check(tooLong))).toContain("two hours");

    // One hour on small consumes 1,800 seconds of the trial, including preparation.
    limits.trialComputeUsedSeconds = limits.trialComputeCapSeconds - 1799;
    expect(await failure(pools.check(input))).toContain("enough trial time");
    limits.trialComputeUsedSeconds--;
    limits.activeSandboxes = limits.maxActiveSandboxes - 1;
    expect((await pools.check(input)).message).toContain("extra starts");
    boat.includedHours = 0.49;
    expect(await failure(pools.check(input))).toContain("included VM time");
    boat.includedHours = 0.5;
    expect((await pools.check(input)).message).toContain("extra starts");
    expect(preparation.checks).toBeGreaterThan(0);
    expect(boat.snapshotRead).toBe(0);
    expect(boat.machines.size).toBe(0);
    expect(boat.bases).toHaveLength(0);
    expect((await api.listWorkerPools({})).leases).toHaveLength(0);
  });
}, 15000);

test("a Boat trial prepares one private base, shares its time with the fork and reuses it for standby", async () => {
  await scenario(async ({ api, boat, preparation, pools, source, trial, clock }, input) => {
    // The remaining 511 seconds cannot round-trip through fractional minutes exactly.
    input.pool!.ttlMinutes = 10;
    const [saved] = (await api.savePoolConfiguration(input)).pools;
    expect(saved).toMatchObject({ managed: true, image, driver: "boat" });
    expect(boat.bases).toHaveLength(0);
    const job = await trial(saved!.revision);
    const base = boat.bases[0]!;
    expect(preparation.installed).toEqual([base]);
    expect(boat.forks).toHaveLength(1);
    expect(boat.forks[0]).toMatchObject({ job, source: base, ttlSeconds: 511 });
    expect(boat.deleted).toEqual([boat.forks[0]!.id]);
    expect(boat.enrolled).toEqual(boat.deleted);
    expect(boat.machines.get(base)?.state).toBe("archived");
    const cached = await source();
    expect(cached).toMatchObject({ sandbox_id: base, state: "ready", generation: saved!.revision });
    expect(cached!.job_id).not.toBe(job);

    const standby = await api.saveWorkerPoolPolicy({ ...saved!.policy!, enabled: true, minReady: 1 });
    expect(await source()).toEqual(cached);
    boat.limits.starts.day.remaining = 1;

    const warm = await eventually(
      async () => {
        await pools.tick();

        return (await pools.store.active())[0];
      },
      (row) => row?.state === "warm",
    );

    expect(warm?.state).toBe("warm");
    expect(boat.forks[1]).toMatchObject({ source: base, job: warm!.id, ttlSeconds: 600 });
    expect(boat.enrolled).toHaveLength(1);
    expect(preparation.installed).toEqual([base]);

    const disabled = await api.saveWorkerPoolPolicy({ ...standby.pools[0]!.policy!, enabled: false, minReady: 0 });
    clock.now += 31000;

    const cleaned = await eventually(
      async () => {
        await pools.tick();

        return (await pools.store.get(warm!.id)).state;
      },
      (state) => state === "deleted",
    );

    expect(cleaned).toBe("deleted");
    expect([...boat.machines.keys()]).toEqual([base]);

    const expired = boat.machines.get(base)!;
    expired.stop = { id: "stop_external", status: "completed" };
    const rejected = await trial(disabled.pools[0]!.revision, "failed");
    expect((await pools.store.get(rejected)).error).toContain("restarted outside Canopy");
    expect(boat.forks).toHaveLength(2);
    expect(boat.deleted).not.toContain(base);

    expired.dataExpiredAt = new Date(clock.now).toISOString();
    expired.snapshotAvailable = false;
    boat.limits.starts.day.remaining = 2;
    const revision = disabled.pools[0]!.revision;
    await trial(revision);
    const replacement = boat.bases[1]!;
    expect(replacement).not.toBe(base);
    expect(boat.deleted).toContain(base);
    expect(boat.forks[2]!.source).toBe(replacement);
    expect(preparation.installed).toEqual([base, replacement]);
    expect((await source())?.sandbox_id).toBe(replacement);
    expect(boat.snapshotRead).toBe(0);

    const edit = await api.getPoolConfiguration({ poolId, revision });
    const invalid = { ...edit.pool!, policy: { ...edit.pool!.policy!, maxRunning: 0 } };
    expect(await failure(api.savePoolConfiguration({ ...edit, pool: invalid }))).toContain("pool limits");
    expect(boat.machines.has(replacement)).toBe(true);
    const changed = { ...edit.pool!, driver: "docker", infrastructure: "docker", size: "" };
    expect(await failure(api.savePoolConfiguration({ ...edit, pool: changed, infrastructure: "docker" }))).toContain(
      "infrastructure",
    );
    expect((await source())?.sandbox_id).toBe(replacement);
    expect(boat.machines.has(replacement)).toBe(true);

    boat.revokedKey = boat.key;
    boat.key = randomBytes(24).toString("hex");
    edit.credentials["apiKey"] = boat.key;
    edit.pool!.image = "saved-build";
    const updated = await api.savePoolConfiguration(edit);
    expect(boat.deleted).toContain(replacement);
    expect(await source()).toBeUndefined();
    const legacy = await api.getPoolConfiguration({ poolId, revision: updated.pools[0]!.revision });
    expect((await api.checkPoolConfiguration(legacy)).message).toContain("saved snapshot");
    expect(boat.snapshotRead).toBe(1);
    const reads = boat.limitsRead;
    await trial(legacy.revision);
    expect(boat.limitsRead).toBe(reads);
    expect(boat.fromSnapshot).toHaveLength(1);
    expect(boat.enrolled.at(-1)).toBe(boat.fromSnapshot[0]);
    expect(boat.deleted.at(-1)).toBe(boat.fromSnapshot[0]);
    expect(boat.forks).toHaveLength(3);
  });
}, 30000);

test("Boat removes a failed preparation and retains the pool until its replacement base is deleted", async () => {
  await scenario(async ({ api, boat, preparation, source, trial }, input) => {
    const saved = await api.savePoolConfiguration(input);
    const ref = { poolId, revision: saved.pools[0]!.revision };
    preparation.fail = true;
    await trial(ref.revision, "failed");
    expect(boat.bases).toHaveLength(1);
    expect(preparation.installed).toEqual(boat.bases);
    expect(boat.deleted).toEqual(boat.bases);
    expect(boat.forks).toHaveLength(0);
    expect(boat.enrolled).toHaveLength(0);
    expect(await source()).toBeUndefined();

    preparation.fail = false;
    boat.loseForkResponse = true;
    await trial(ref.revision);
    expect(boat.forks).toHaveLength(1);
    expect(boat.enrolled).toEqual([boat.forks[0]!.id]);
    const base = boat.bases[1]!;
    expect([...boat.machines.keys()]).toEqual([base]);

    boat.refuseDeletion = true;
    expect(await failure(api.deletePoolConfiguration(ref))).toContain("remove the Boat base");
    expect((await source())?.sandbox_id).toBe(base);
    expect((await api.getPoolConfiguration(ref)).storedCredentials).toEqual(["apiKey"]);

    boat.refuseDeletion = false;
    expect((await api.deletePoolConfiguration(ref)).pools).toHaveLength(0);
    expect(boat.deleted.at(-1)).toBe(base);
    expect(boat.machines.size).toBe(0);
    expect(await source()).toBeUndefined();
  });
}, 25000);

test("after a gateway restart an interrupted Boat installation is discarded before any fork", async () => {
  const file = join(tempDir("boat-restart-"), "gateway.sqlite");
  const master = randomBytes(32);
  const boat = new Boat();
  const first = await openScriptedSqliteTestGateway(file, master, {});

  const id = await withBoat(first, boat, async ({ api, preparation, pools, source }) => {
    const saved = await api.savePoolConfiguration(await draft(first, boat.key));
    preparation.pause = true;

    const trial = await api.testPoolWorker({
      poolId,
      revision: saved.pools[0]!.revision,
      clientRequestId: Bun.randomUUIDv7(),
      confirmed: true,
    });

    await pools.tick();

    const installing = await eventually(
      source,
      (row) => preparation.installed.length > 0 && row?.sandbox_id === preparation.installed[0],
    );

    expect(preparation.installed).toHaveLength(1);
    expect(installing).toMatchObject({ state: "creating", sandbox_id: preparation.installed[0]! });

    return trial.id;
  });

  expect(boat.deleted).toHaveLength(0);
  const next = await openScriptedSqliteTestGateway(file, master, {}, first);
  await withBoat(next, boat, async ({ finish, source }) => {
    const result = await finish(id, "failed");
    expect(result.error).toContain("preparation was interrupted");
    expect(boat.deleted).toEqual(boat.bases);
    expect(boat.machines.size).toBe(0);
    expect(boat.forks).toHaveLength(0);
    expect(await source()).toBeUndefined();
  });
}, 20000);

test("two simultaneous Boat requests share one clean base and enroll separate copies", async () => {
  await scenario(async ({ api, boat, preparation, pools, source }, input) => {
    input.pool!.policy!.maxRunning = 2;
    const saved = await api.savePoolConfiguration(input);
    const revision = saved.pools[0]!.revision;

    const request = () =>
      pools.test(
        create(ui.TestPoolWorkerRequestSchema, {
          poolId,
          revision,
          clientRequestId: Bun.randomUUIDv7(),
          confirmed: true,
        }),
      );

    const first = await request();
    const second = await request();

    const results = await eventually(
      async () => {
        await pools.tick();

        return Promise.all([pools.store.get(first.id), pools.store.get(second.id)]);
      },
      (rows) => rows.every((row) => row.state === "deleted" || row.state === "failed"),
      10_000,
    );

    expect(results.map((row) => row.state)).toEqual(["deleted", "deleted"]);
    expect(boat.bases).toHaveLength(1);
    expect(preparation.installed).toEqual(boat.bases);
    const base = boat.bases[0]!;
    expect((await source())?.sandbox_id).toBe(base);
    expect(boat.forks.map((f) => f.source)).toEqual([base, base]);
    expect(new Set(boat.forks.map((f) => f.job))).toEqual(new Set([first.id, second.id]));
    expect(new Set(boat.enrolled).size).toBe(2);
    expect(boat.enrolled).not.toContain(base);
    expect([...boat.machines.keys()]).toEqual([base]);
    expect(results[0].worker_id).not.toBe(results[1].worker_id);
  });
}, 15000);
