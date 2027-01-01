import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { randomBytes } from "node:crypto";
import { SqlClient } from "effect/sql";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import type { PoolDriver, PoolTemplate } from "../../apps/gateway/src/worker-pools/driver.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

const template: PoolTemplate = {
  id: "build",
  name: "Build",
  driver: "external",
  command: "",
  gatewayUrl: "https://example.test",
  fingerprint: "",
  image: "base",
  size: "",
  cpus: 2,
  memoryMb: 4096,
  ttlMinutes: 60,
  hourlyUsd: 1,
  provider: "codex",
  profileId: "agent",
  projectIds: [],
};

async function project(gw: ScriptedTestGateway) {
  const { api, workerId } = gw;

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
  const projectId = (await api.createProject({ name: "Pool test" })).project!.id;
  const workspace = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!;

  return create(ui.RequestPoolWorkerRequestSchema, {
    clientRequestId: Bun.randomUUIDv7(),
    projectId,
    sourceWorkspaceId: workspace.id,
    poolId: template.id,
    revision: "a".repeat(64),
  });
}

function policy(maxRunning: number, minReady = 0) {
  return create(ui.WorkerPoolPolicySchema, {
    poolId: "build",
    enabled: true,
    minReady,
    maxRunning,
    monthlyUsd: 1,
    idleMinutes: 10,
    retentionDays: 2,
    lifecycle: "suspend",
  });
}

function allocation() {
  const requested = Promise.withResolvers<string>();
  const created = Promise.withResolvers<string>();
  const destroyed: string[] = [];

  const driver: PoolDriver = {
    async create(id) {
      requested.resolve(id);

      return created.promise;
    },
    async inspect() {
      return "running";
    },
    async enroll() {
      throw new Error("Unexpected enrollment");
    },
    async start() {
      throw new Error("Unexpected start");
    },
    async stop() {
      throw new Error("Unexpected stop");
    },
    async destroy(id) {
      destroyed.push(id);
    },
  };

  return { driver, requested, created, destroyed };
}

test("a concurrent duplicate shares a reservation, and cancellation survives a restart even after a lost create response", async () => {
  const file = join(tempDir("pool-cancel-"), "gateway.sqlite");
  const key = randomBytes(32);
  let now = Date.UTC(2026, 1, 1);
  const a = allocation();
  const gw = await openScriptedSqliteTestGateway(file, key, {});

  const pools = new WorkerPools(
    gw.core,
    [template],
    () => a.driver,
    () => now,
  );

  const input = await project(gw);
  const second = create(ui.RequestPoolWorkerRequestSchema, { ...input, clientRequestId: Bun.randomUUIDv7() });

  try {
    await pools.save(policy(2));
    const [lease, other] = await Promise.all([pools.request(input), pools.request(input)]);
    expect(lease.id).toBe(other.id);
    await pools.tick();
    expect(await a.requested.promise).toBe(lease.id);
    now += 900_000;
    const queued = await pools.request(second);
    await pools.tick();
    expect((await pools.store.get(queued.id)).state).toBe("queued");
    expect((await pools.list()).pools[0]!.spentUsd).toBeCloseTo(0.25);
    await pools.manage(lease.id, "cancel");
    a.created.resolve("late-resource");
  } finally {
    a.created.resolve("late-resource");
    await pools.stop();
    await gw.close();
  }

  const next = await openScriptedSqliteTestGateway(file, key, {}, gw);

  let attempts = 0;

  const resumed = new WorkerPools(
    next.core,
    [template],
    () => ({
      ...a.driver,
      async destroy(id) {
        if (++attempts === 1) throw new Error("Provider unavailable");
        await a.driver.destroy(id);
      },
    }),
    () => now,
  );

  try {
    const original = await resumed.request(input);
    expect(original.state).toBe("deleting");
    await resumed.tick();

    const pending = await eventually(
      () => resumed.store.get(original.id),
      (r) => Boolean(r.error),
    );

    expect(pending.state).toBe("deleting");
    expect(pending.error).toContain("retry");
    now += 31000;
    await resumed.tick();

    const result = await eventually(
      () => resumed.store.get(original.id),
      (r) => r.state === "deleted",
    );

    expect(result.state).toBe("deleted");
    expect(result.error).toBe("");
    expect(a.destroyed).toEqual([original.id]);
    expect((await resumed.request(second)).state).toBe("queued");
    expect((await resumed.list()).pools[0]!.spentUsd).toBeCloseTo(931 / 3600);
  } finally {
    await resumed.stop();
    await next.close();
  }
}, 20000);

test("restarting during a paid launch resolves and persists the late server before retrying deletion", async () => {
  const file = join(tempDir("pool-intent-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, {});
  const input = await project(gw);
  let now = Date.UTC(2026, 1, 1);
  let launches = 0;
  const a = allocation();
  const lookups: string[] = [];
  const persisted: string[] = [];

  const driver: PoolDriver = {
    ...a.driver,
    reservation: {
      initial: "unused",
      durable: true,
      reserve: async (id) => "pending-" + id,
      pending: (resource) => resource.startsWith("pending-"),
      async resolve(pending) {
        lookups.push(pending);

        return lookups.length === 1 ? undefined : "server-123";
      },
    },
    withSignal(signal) {
      return {
        ...this,
        async create(id) {
          launches++;
          a.requested.resolve(id);

          return new Promise<string>((_, reject) =>
            signal.addEventListener("abort", () => reject(new Error("Lost response")), { once: true }),
          );
        },
      };
    },
    async destroy(resource) {
      persisted.push((await resumed.store.get(await a.requested.promise)).resource);
      a.destroyed.push(resource);

      if (a.destroyed.length === 1) throw new Error("Lost delete response");
    },
  };

  const pools = new WorkerPools(
    gw.core,
    [template],
    () => driver,
    () => now,
  );

  try {
    await pools.save(policy(1));
    const lease = await pools.request(input);
    await pools.tick();
    expect(await a.requested.promise).toBe(lease.id);
    expect((await pools.store.get(lease.id)).resource).toBe("pending-" + lease.id);
  } finally {
    await pools.stop();
    await gw.close();
  }

  const next = await openScriptedSqliteTestGateway(file, key, {}, gw);

  const resumed: WorkerPools = new WorkerPools(
    next.core,
    [template],
    () => driver,
    () => now,
  );

  try {
    const { id } = await resumed.request(input);
    const read = () => resumed.store.get(id);

    async function advance() {
      now += 31000;
      await resumed.tick();

      return read();
    }

    expect((await read()).state).toBe("creating");
    await resumed.tick();
    expect((await eventually(read, (row) => row.state === "deleting")).state).toBe("deleting");
    await resumed.tick();
    await eventually(read, () => lookups.length === 1);
    expect(lookups).toEqual(["pending-" + id]);
    expect(a.destroyed).toEqual([]);
    const done = await eventually(advance, (row) => row.state === "failed");
    expect(done.state).toBe("failed");
    expect(done.resource).toBe("");
    expect(lookups).toEqual(["pending-" + id, "pending-" + id]);
    expect(persisted).toEqual(["server-123", "server-123"]);
    expect(a.destroyed).toEqual(["server-123", "server-123"]);
    expect(launches).toBe(1);
  } finally {
    await resumed.stop();
    await next.close();
  }
}, 20000);

test("a warm slot hands off its original resource, runtime and billing exactly once before enrollment", async () => {
  const gw = await openScriptedSqliteTestGateway(join(tempDir("pool-warm-"), "gateway.sqlite"), randomBytes(32), {});
  const now = Date.UTC(2026, 1, 1);
  let clock = now;
  const a = allocation();
  const handedOff = Promise.withResolvers<string>();

  const pool = new WorkerPools(
    gw.core,
    [template],
    () => ({
      ...a.driver,
      async enroll(resource) {
        handedOff.resolve(resource);
        throw new Error("Enrollment unavailable");
      },
    }),
    () => clock,
  );

  try {
    const input = await project(gw);
    await pool.save(policy(1, 1));
    await pool.tick();
    const warm = await a.requested.promise;
    a.created.resolve("provider-" + warm);
    expect(
      (
        await eventually(
          () => pool.store.get(warm),
          (r) => r.state === "warm",
        )
      ).state,
    ).toBe("warm");
    clock += 1_800_000;
    const job = await pool.request(input);

    const other = await pool.request(
      create(ui.RequestPoolWorkerRequestSchema, { ...input, clientRequestId: Bun.randomUUIDv7() }),
    );

    await pool.tick();
    expect(await handedOff.promise).toBe("provider-" + warm);

    const row = await eventually(
      () => pool.store.get(job.id),
      (r) => r.state === "deleting",
    );

    expect(row.state).toBe("deleting");
    expect(row.expires_ms).toBe(now + 3_600_000);
    expect((await pool.store.get(warm)).state).toBe("deleted");
    expect((await pool.store.get(other.id)).state).toBe("queued");
    clock += 60_000;
    await pool.tick();
    expect(
      (
        await eventually(
          () => pool.store.get(job.id),
          (r) => r.state === "failed",
        )
      ).state,
    ).toBe("failed");
    expect(a.destroyed).toEqual(["provider-" + warm]);
    const snapshot = await pool.list();
    expect(snapshot.pools[0]!.spentUsd).toBeCloseTo(31 / 60);
    expect(snapshot.leases.find((l) => l.id === job.id)?.costUsd).toBeCloseTo(31 / 60);
    const setup = await gw.api.getWorkerSetup({});
    expect(setup.enrollments.find((e) => e.id === row.enrollment_id)?.revokedAt).toBeDefined();
  } finally {
    a.created.resolve("unused");
    await pool.stop();
    await gw.close();
  }
}, 15000);

test("the runtime deadline stops a disconnected worker even when provider inspection is unavailable", async () => {
  const gw = await startScriptedSqliteTestGateway();
  let now = Date.UTC(2026, 1, 1);
  const stopped: string[] = [];

  const driver: PoolDriver = {
    ...allocation().driver,
    async inspect() {
      throw new Error("Status service unavailable");
    },
    async stop(resource) {
      stopped.push(resource);
    },
  };

  const pools = new WorkerPools(
    gw.core,
    [template],
    () => driver,
    () => now,
  );

  try {
    const input = await project(gw);
    const { workerId } = await gw.addWorker("Offline");
    await pools.save(policy(1));
    const lease = await pools.request(input);
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
      UPDATE worker_pool_leases SET state='ready', worker_id=${workerId}, resource='original-vm',
      expires_ms=${now + 60000} WHERE id=${lease.id}`,
      ),
    );
    now += 60_000;

    const final = await eventually(
      async () => {
        await pools.tick();

        return pools.store.get(lease.id);
      },
      (row) => row.state === "stopped",
    );

    expect(final.state).toBe("stopped");
    expect(final.error).toContain("runtime limit");
    expect(stopped).toEqual(["original-vm"]);
  } finally {
    await pools.stop();
    await gw.close();
  }
}, 15000);

test("lowering the template rate keeps existing running intervals reserved at the original rate", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const now = Date.UTC(2026, 1, 1);
  const a = allocation();

  const original = new WorkerPools(
    gw.core,
    [template],
    () => a.driver,
    () => now,
  );

  const lower = new WorkerPools(
    gw.core,
    [{ ...template, hourlyUsd: 0.25 }],
    () => a.driver,
    () => now,
  );

  try {
    const input = await project(gw);
    await original.save(policy(2));
    const first = await original.request(input);
    await original.tick();
    expect(await a.requested.promise).toBe(first.id);

    // Replacing an operator template does not reprice the already committed hour.
    await lower.save(policy(2));
    const second = await lower.request({ ...input, clientRequestId: Bun.randomUUIDv7() });
    await lower.tick();
    const row = await lower.store.get(second.id);
    expect(row.state).toBe("queued");
    expect(row.error).toContain("monthly budget");

    await lower.save({ ...policy(2), monthlyUsd: 1.25 });
    await lower.tick();
    expect((await lower.store.get(second.id)).state).toBe("creating");
  } finally {
    a.created.resolve("provider-resource");
    await lower.stop();
    await original.stop();
    await gw.close();
  }
}, 15_000);

test("pool stop waits for transient messages and deletion is blocked by work queued during the wait", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const host = await gw.addWorker("Pool");
  const remote = await gw.connect(host.workerId, host.credential, "linux");
  const link = gw.core.link.connections.get(host.workerId)!;
  const command = Bun.randomUUIDv7();
  let hold = true;
  let disconnect = false;
  let release: (() => void) | undefined;
  let pending: ReturnType<typeof link.sendCommand> | undefined;

  const pools = new WorkerPools(gw.core, [template], undefined, Date.now, async () => {
    release?.();
    await pending;

    if (disconnect) {
      remote.link.close();
      expect(await eventually(async () => !link.isOpen, Boolean)).toBe(true);
    }

    if (hold)
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`INSERT INTO worker_commands(id,worker_id,kind,payload,expires_at)
      VALUES(${command},${host.workerId},'unloadThread',x'', '2099-12-13T10:00:00.000000Z')`,
        ),
      );
  });

  async function transient() {
    const sent = Promise.withResolvers<void>();
    remote.handlers.set("listGitRefs", (_, reply) => {
      release = () => {
        release = undefined;
        reply(true);
      };

      sent.resolve();
    });
    pending = link.sendCommand({ case: "listGitRefs", value: { repoPath: "/repo" } });
    await sent.promise;
    expect(link.idle).toBe(false);
  }

  try {
    const input = await project(gw);
    await pools.save(policy(1));
    const { id } = await pools.request(input);
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`UPDATE worker_pool_leases SET state='ready',worker_id=${host.workerId},resource='fixture' WHERE id=${id}`,
      ),
    );

    await transient();
    await expect(pools.manage(id, "delete")).rejects.toThrow("Wait for this worker to finish");
    expect((await pools.store.get(id)).state).toBe("ready");
    hold = false;
    await gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql`DELETE FROM worker_commands WHERE id=${command}`));

    await transient();
    expect((await pools.manage(id, "stop")).state).toBe("stopping");
    await pools.store.move(await pools.store.get(id), "stopped");
    disconnect = true;
    await transient();
    await expect(pools.manage(id, "delete")).rejects.toThrow("connection changed");
    expect((await pools.store.get(id)).state).toBe("stopped");
  } finally {
    release?.();
    await pending;
    await pools.stop();
    await gw.close();
  }
}, 15000);
