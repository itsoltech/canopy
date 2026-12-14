import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { PoolTailnet } from "./support/pool-tailnet.ts";
import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { create, isMessage } from "@bufbuild/protobuf";
import {
  ui,
  DockerPoolOperationSchema,
  Provider,
  ProviderProfileKind,
  WorkerEnrollmentService,
} from "@canopy/contracts";
import { DOCKER_POOL_TAILSCALE_CAPABILITY, DOCKER_POOL_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { SqlClient } from "effect/sql";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import type { ScriptedTestGateway } from "./support/gateway.ts";
import {
  openScriptedSqliteTestGateway,
  startScriptedSqliteTestGateway,
  startSqliteTestGateway,
} from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedWorker } from "./support/scripted-worker.ts";

const capable = { hello: { capabilities: [DOCKER_POOL_CAPABILITY] } };
const engine = createHash("sha256").update("original-engine").digest("hex");
const poolId = "build";

async function configure({ api }: ScriptedTestGateway, workerId: string, enabled = false, connectionMode = "direct") {
  const { proxy } = await api.saveProxy({
    name: "Pool endpoint",
    kind: "openai",
    baseUrl: "https://pool.example.test",
    secret: randomBytes(24).toString("hex"),
  });

  await api.saveProviderInstance({
    harness: Provider.CODEX,
    id: "agent",
    create: true,
    label: "Assigned",
    kind: ProviderProfileKind.CLIPROXYAPI,
    proxyId: proxy!.id,
  });

  const saved = await api.savePoolConfiguration({
    infrastructure: "docker",
    connectionMode,
    settings: { dockerHost: "worker", workerId },
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: poolId,
      name: "Build",
      driver: "docker",
      image: "canopy-build:local",
      cpus: 3,
      memoryMb: 6144,
      ttlMinutes: 45,
      provider: "codex",
      profileId: "agent",
      policy: { poolId, enabled, maxRunning: 1, idleMinutes: 15, retentionDays: 3, lifecycle: "suspend" },
    },
  });

  return saved.pools[0]!.revision;
}

async function trial(gw: ScriptedTestGateway, workerId: string) {
  return gw.api.testPoolWorker({
    poolId,
    revision: await configure(gw, workerId),
    clientRequestId: Bun.randomUUIDv7(),
    confirmed: true,
  });
}

// Keep the one-use invitation out of assertion failures.
function operations(worker: ScriptedWorker) {
  return worker.commands
    .filter((command) => command.case === "dockerPool")
    .map(({ value: { action, resource, expectedEngine, token } }) => [
      action,
      resource,
      expectedEngine,
      Boolean(token),
    ]);
}

test("a Docker trial pins the engine before create and sends the invitation and cleanup only to the selected host", async () => {
  const file = join(tempDir("pool-net-"), "gateway.sqlite");
  const key = randomBytes(32);
  const first = await startSqliteTestGateway(file, key);
  const tailnet = new PoolTailnet();
  const restore = tailnet.intercept();

  try {
    await first.api.savePoolTailscale({ clientSecret: tailnet.secret });
  } finally {
    restore();
    await first.close();
  }

  const gw = await openScriptedSqliteTestGateway(file, key, { worker: capable });
  const client = createClient(WorkerEnrollmentService, createGrpcTransport({ baseUrl: gw.grpcUrl }));
  const pools = gw.core.workerPools;

  const listener = new NetworkAccess({
    store: new ComputerStore(gw.runtime, gw.userId, key),
    host: "127.0.0.1",
    detect: () => [
      { host: "192.0.2.10", kind: "lan", interfaceName: "fixture" },
      { host: "100.64.1.2", kind: "tailscale", interfaceName: "tailscale0" },
    ],
  });

  gw.core.network = listener;
  const reset = tailnet.intercept();

  try {
    await listener.start();
    await listener.update(create(ui.UpdateNetworkAccessRequestSchema, { action: "set_enabled", enabled: true }));
    const selected = await gw.addWorker("Docker host");

    const host = await gw.connect(selected.workerId, selected.credential, "linux", {
      hello: { capabilities: [DOCKER_POOL_CAPABILITY, DOCKER_POOL_TAILSCALE_CAPABILITY] },
    });

    const revision = await configure(gw, selected.workerId, false, "auto");
    const remote = await gw.api.getPoolConfiguration({ poolId, revision });
    expect(remote.connectionMode).toBe("tailscale");
    expect(remote.gatewayUrl).toBe("https://100.64.1.2:" + listener.port);

    const local = await pools.catalog.validate({
      ...remote,
      settings: { dockerHost: "gateway" },
      connectionMode: "auto",
    });

    expect(local.template.tailscale).toBeUndefined();
    expect(local.template.gatewayUrl).toBe("https://192.0.2.10:" + listener.port);
    expect(local.template.fingerprint).toBe(listener.fingerprint);

    const { id } = await gw.api.testPoolWorker({
      poolId,
      revision,
      clientRequestId: Bun.randomUUIDv7(),
      confirmed: true,
    });

    const container = "canopy-pool-" + id;
    let reservation = "";
    let persisted: boolean | undefined;
    let privateJoin = false;
    let enrolled: ScriptedWorker | undefined;
    let enrolledId = "";

    host.handlers.set("dockerPool", async (op, reply, commandId) => {
      if (!isMessage(op, DockerPoolOperationSchema)) return reply(false);

      if (op.action === "identity") return reply(true, { dockerPool: { value: engine } });

      if (op.action === "create") {
        reservation = (await pools.store.get(id)).resource;

        return reply(true, { dockerPool: { value: "canopy-pool-" + op.resource } });
      }

      if (op.action === "enroll" && commandId) {
        const rows = await gw.runtime.runPromise(
          SqlClient.SqlClient.use((sql) => sql`SELECT id FROM worker_commands WHERE id=${commandId}`),
        );

        persisted = rows.length > 0;
        privateJoin =
          op.tailscale &&
          tailnet.accepts(op.tailscaleKey) &&
          op.gatewayUrl === remote.gatewayUrl &&
          op.fingerprint === listener.fingerprint;

        const { workerId, workerCredential } = await client.enroll({
          enrollmentToken: op.token,
          host: { hostname: "trial", os: "linux", arch: "x64" },
        });

        enrolledId = workerId;
        enrolled = await gw.connect(workerId, workerCredential, "linux", capable);
      }

      reply(true, { dockerPool: { value: "" } });
    });

    const final = await eventually(
      async () => {
        await pools.tick();

        return pools.store.get(id);
      },
      (row) => row.state === "deleted" || row.state === "failed",
    );

    expect(reservation).toBe(`docker-pending:${engine}:${id}`);
    expect(operations(host)).toEqual([
      ["identity", "", "", false],
      ["create", id, engine, false],
      ["enroll", container, engine, true],
      ["destroy", container, engine, false],
    ]);
    expect(persisted).toBe(false);
    expect(privateJoin).toBe(true);
    expect(tailnet.issued).toBe(1);
    expect(JSON.stringify(host.commands).includes(tailnet.secret)).toBe(false);
    expect(
      host.commands.some((c) => c.case === "dockerPool" && c.value.action !== "enroll" && !!c.value.tailscaleKey),
    ).toBe(false);
    expect(operations(gw.worker)).toEqual([]);
    expect(enrolled && operations(enrolled)).toEqual([]);
    expect(final).toMatchObject({
      state: "deleted",
      worker_id: enrolledId,
      error: "",
      resource: `docker:${engine}:${id}`,
    });
    expect(await pools.store.archived(enrolledId)).toBe(true);
    expect(await pools.store.archived(selected.workerId)).toBe(false);
  } finally {
    reset();
    await listener.close();
    await gw.close();
  }
}, 15000);

test("after a lost create reply, a restarted gateway waits for the original Docker engine before releasing the slot", async () => {
  const file = join(tempDir("pool-docker-"), "gateway.sqlite");
  const key = randomBytes(32);
  const options = { worker: capable };
  const first = await openScriptedSqliteTestGateway(file, key, options);
  let selected: Awaited<ReturnType<ScriptedTestGateway["addWorker"]>>;
  let id: string;
  let now: number;

  try {
    selected = await first.addWorker("Docker host");
    const host = await first.connect(selected.workerId, selected.credential, "linux", capable);
    id = (await trial(first, selected.workerId)).id;
    host.handlers.set("dockerPool", (op, reply) => {
      if (!isMessage(op, DockerPoolOperationSchema)) return reply(false);

      if (op.action === "identity") return reply(true, { dockerPool: { value: engine } });
      host.link.close();
    });
    const pools = first.core.workerPools;
    await pools.tick();

    const pending = await eventually(
      () => pools.store.get(id),
      (row) => row.state === "deleting",
    );

    expect(operations(host)).toEqual([
      ["identity", "", "", false],
      ["create", id, engine, false],
    ]);
    expect(pending).toMatchObject({ state: "deleting", resource: `docker-pending:${engine}:${id}` });
    now = Number(pending.updated_ms);
    await expect(first.core.workers.manage(selected.workerId, "archive")).rejects.toThrow(/Docker host/);
    expect(operations(first.worker)).toEqual([]);
  } finally {
    await first.close();
  }

  const next = await openScriptedSqliteTestGateway(file, key, options, first);
  const pools = new WorkerPools(next.core, [], undefined, () => now);

  try {
    // Drain the offline sweep before allowing the selected host to reconnect.
    await next.core.workerPools.tick();
    await next.core.workerPools.stop();
    expect(await pools.store.get(id)).toMatchObject({ state: "deleting", resource: `docker-pending:${engine}:${id}` });

    const host = await next.connect(selected.workerId, selected.credential, "linux", capable);
    let activeEngine = createHash("sha256").update("replacement-engine").digest("hex");
    host.handlers.set("dockerPool", (op, reply) => {
      if (!isMessage(op, DockerPoolOperationSchema)) return reply(false);

      if (op.expectedEngine !== activeEngine) {
        activeEngine = engine;

        return reply(false, { errorCode: "DOCKER_POOL_PROBE_FAILED", errorMessage: "The Docker engine changed." });
      }

      reply(true, { dockerPool: { value: op.action === "inspect" ? "running" : "" } });
    });

    const final = await eventually(
      async () => {
        // Advance through retry backoff while still inside the uncertain-creation window.
        now += 2500;
        await pools.tick();

        return pools.store.get(id);
      },
      (row) => row.state !== "deleting",
    );

    const container = "canopy-pool-" + id;
    expect(operations(host)).toEqual([
      ["inspect", container, engine, false],
      ["inspect", container, engine, false],
      ["destroy", container, engine, false],
    ]);
    expect(operations(next.worker)).toEqual([]);
    expect(final.state).toBe("failed");
    expect(final.error).toContain("setup");
    await next.core.workers.manage(selected.workerId, "archive");
    expect(await pools.store.archived(selected.workerId)).toBe(true);
  } finally {
    await pools.stop();
    await next.close();
  }
}, 20000);

test("an offline Docker host defers billing until reconnect and a failed identity check needs no container cleanup", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: capable });
  const pools = gw.core.workerPools;
  const { api } = gw;

  try {
    const selected = await gw.addWorker("Docker host");
    const host = await gw.connect(selected.workerId, selected.credential, "linux", capable);
    host.link.close();

    const snapshot = await eventually(
      () => api.listWorkerPools({}),
      (state) => state.dockerWorkers.some((w) => w.id === selected.workerId && !w.online),
    );

    expect(snapshot.dockerWorkers.find((w) => w.id === selected.workerId)?.online).toBe(false);
    const poolRevision = await configure(gw, selected.workerId, true);
    const projectId = (await api.createProject({ name: "Build" })).project!.id;

    const sourceWorkspaceId = (await api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" }))
      .workspace!.id;

    const lease = await api.requestPoolWorker({
      poolId,
      poolRevision,
      projectId,
      sourceWorkspaceId,
      clientRequestId: Bun.randomUUIDv7(),
      revision: "a".repeat(64),
    });

    await pools.tick();
    const queued = await pools.store.get(lease.id);
    expect(queued.state).toBe("queued");
    expect(queued.error).toContain("reconnect");
    expect(await pools.store.costs()).toHaveLength(0);

    const connected = await gw.connect(selected.workerId, selected.credential, "linux", capable);
    connected.handlers.set("dockerPool", (_, reply) => reply(false, { errorCode: "DOCKER_POOL_FAILED" }));

    const failed = await eventually(
      async () => {
        await pools.tick();

        return pools.store.get(lease.id);
      },
      (row) => row.state === "failed",
    );

    expect(failed.state).toBe("failed");
    expect(operations(connected)).toEqual([["identity", "", "", false]]);
    expect(operations(gw.worker)).toEqual([]);
  } finally {
    await pools.stop();
    await gw.close();
  }
}, 15000);
