import { expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui, WorkerEnrollmentService } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { SqlClient } from "effect/sql";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { startGatewayRpc } from "./support/gateway-rpc.ts";
import { startScriptedSqliteTestGateway, startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually } from "./support/scripted-worker.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { git, commit } from "./support/worktrees.ts";
import { failure } from "./support/gateway.ts";

type Gateway = Awaited<ReturnType<typeof startSqliteTestGateway>>;

const poolId = "build";
const image = "canopy-build";

const policy = {
  poolId,
  enabled: false,
  maxRunning: 1,
  monthlyUsd: 12,
  idleMinutes: 15,
  retentionDays: 3,
  lifecycle: "suspend",
};

async function addProfile(api: Gateway["api"]) {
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
}

async function draft(api: Gateway["api"], apiKey: string) {
  await addProfile(api);

  return create(ui.PoolConfigurationSchema, {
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
      policy,
    },
    infrastructure: "boat",
    gatewayUrl: "https://gateway.example.test",
    credentials: { apiKey },
  });
}

// Assert on booleans so a regression cannot print a credential in test output.
function redacted(response: ui.PoolConfiguration | ui.WorkerPoolsSnapshot, ...keys: string[]) {
  const bytes =
    response.$typeName === "canopy.ui.v1.PoolConfiguration"
      ? toBinary(ui.PoolConfigurationSchema, response)
      : toBinary(ui.WorkerPoolsSnapshotSchema, response);

  for (const key of keys) expect(Buffer.from(bytes).includes(key)).toBe(false);
}

async function rejected(
  operation: Promise<ui.WorkerPoolsSnapshot | ui.WorkerPoolLease | ui.PoolConfiguration | ui.PoolCheckResult>,
  ...keys: string[]
) {
  try {
    await operation;
  } catch (error) {
    const failure = ConnectError.from(error);

    for (const key of keys) expect(failure.message.includes(key)).toBe(false);
    expect(failure.code).toBe(Code.FailedPrecondition);

    return;
  }

  throw new Error("The gateway accepted an invalid pool operation");
}

async function checkSavedKey(api: Gateway["api"], config: ui.PoolConfiguration, key: string) {
  const response = Response.json({ ok: true, snapshot: { name: image, status: "ready" } });
  const provider = spyOn(globalThis, "fetch").mockResolvedValue(response);

  try {
    const check = await api.checkPoolConfiguration(config);
    expect(check.message.includes(key)).toBe(false);
    expect(provider.mock.calls.length).toBe(1);
    const [url, options] = provider.mock.calls[0]!;
    expect(String(url).endsWith("/saved-snapshots/" + image)).toBe(true);
    expect(options?.method).toBe("GET");
    expect(new Headers(options?.headers).get("authorization") === "Bearer " + key).toBe(true);

    provider.mockResolvedValue(Response.json({ message: key }, { status: 401 }));
    await rejected(api.checkPoolConfiguration(config), key);
    expect(provider.mock.calls.length).toBe(2);
  } finally {
    provider.mockRestore();
  }
}

test("pool defaults skip loopback and pin only addresses advertised by the TLS listener", async () => {
  const key = randomBytes(32);
  const gw = await startSqliteTestGateway(join(tempDir("pool-route-"), "gateway.sqlite"), key);
  const { api } = gw;

  const network = new NetworkAccess({
    store: new ComputerStore(gw.runtime, gw.userId, key),
    host: "127.0.0.1",
    detect: () => [{ host: "192.0.2.20", kind: "lan", interfaceName: "fixture" }],
  });

  gw.core.network = network;

  async function override(workerGatewayUrl: string) {
    const settings = await api.getSettings({});
    await api.updateUserSettings({ expectedVersion: settings.user!.version, workerGatewayUrl });

    return (await api.listWorkerPools({})).connectionDefaults;
  }

  try {
    await network.start();
    await network.update(create(ui.UpdateNetworkAccessRequestSchema, { action: "set_enabled", enabled: true }));
    expect(network.fingerprint).toMatch(/^[a-f0-9]{64}$/i);
    const gatewayUrl = `https://192.0.2.20:${network.port}`;
    expect(await override("https://127.0.0.1:7443")).toMatchObject({ gatewayUrl, fingerprint: network.fingerprint });
    const external = "https://workers.example.test:7443";
    expect(await override(external)).toMatchObject({ gatewayUrl: external, fingerprint: "" });
  } finally {
    await network.close();
    await gw.close();
  }
}, 15000);

test("a disabled pool can wait for model access and a worker route without authorizing a test or launch", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pool-connection-"), "gateway.sqlite"), randomBytes(32));
  const { api } = gw;

  try {
    const snapshot = await api.listWorkerPools({});
    expect(snapshot.profiles).toHaveLength(0);
    expect(snapshot.connectionDefaults?.gatewayUrl).toBe("");

    const saved = await api.savePoolConfiguration({
      pool: { id: poolId, name: "Build", driver: "docker", image, cpus: 2, memoryMb: 4096, ttlMinutes: 60, policy },
      infrastructure: "docker",
    });

    const pool = saved.pools[0]!;
    expect(pool).toMatchObject({ connectionIncomplete: true, profileId: "", policy: { enabled: false } });
    const current = await api.getPoolConfiguration({ poolId, revision: pool.revision });
    expect(current.gatewayUrl).toBe("");
    const trial = { poolId, revision: pool.revision, confirmed: true, clientRequestId: Bun.randomUUIDv7() };
    expect(await failure(api.testPoolWorker(trial))).toContain("gateway address is missing");
    expect(await failure(api.saveWorkerPoolPolicy({ ...pool.policy!, enabled: true }))).toContain(
      "gateway address is missing",
    );

    current.gatewayUrl = "https://workers.example.test:7443";
    const updated = (await api.savePoolConfiguration(current)).pools[0]!;
    expect(await failure(api.testPoolWorker({ ...trial, revision: updated.revision }))).toContain(
      "agent profile is missing",
    );
    expect(await failure(api.saveWorkerPoolPolicy({ ...updated.policy!, enabled: true }))).toContain(
      "agent profile is missing",
    );
    const edit = await api.getPoolConfiguration({ poolId, revision: updated.revision });
    edit.pool!.policy!.enabled = true;
    expect(await failure(api.savePoolConfiguration(edit))).toContain("agent profile is missing");
    edit.pool!.provider = "codex";
    edit.pool!.profileId = "agent";
    edit.pool!.policy!.enabled = false;
    expect(await failure(api.savePoolConfiguration(edit))).toContain("shared API endpoint");
    await addProfile(api);
    edit.pool!.policy!.enabled = true;
    const ready = await api.savePoolConfiguration(edit);
    expect(ready.pools[0]).toMatchObject({
      connectionIncomplete: false,
      profileId: "agent",
      policy: { enabled: true },
    });
    expect(ready.leases).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 15000);

test("the owner can reopen a pool, check its snapshot and rotate its write-only key without allocating a worker", async () => {
  const file = join(tempDir("pool-config-"), "gateway.sqlite");
  const master = randomBytes(32);
  const original = randomBytes(24).toString("hex");
  const replacement = randomBytes(24).toString("hex");
  const first = await startSqliteTestGateway(file, master);
  let revision: string;

  try {
    const input = await draft(first.api, original);
    const saved = await first.api.savePoolConfiguration(input);
    redacted(saved, original);
    expect(saved.profiles).toContainEqual(
      expect.objectContaining({
        provider: "codex",
        profileId: "agent",
        label: "Assigned",
      }),
    );
    const pool = saved.pools.find((p) => p.id === poolId)!;
    expect(pool).toMatchObject({ managed: true, infrastructure: "boat", policy });
    revision = pool.revision;
    expect(revision).not.toBe("");

    const [row] = await first.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ config: string; credentials: Uint8Array }>`
        SELECT config,credentials FROM worker_pool_configurations
        WHERE owner_user_id=${first.userId} AND pool_id=${poolId}`,
      ),
    );

    expect(row!.config.includes(original)).toBe(false);
    expect(row!.credentials.length).toBeGreaterThan(0);
    expect(Buffer.from(row!.credentials).includes(original)).toBe(false);
  } finally {
    await first.close();
  }

  const next = await startSqliteTestGateway(file, master);
  const { api } = next;

  try {
    const snapshot = await api.listWorkerPools({});
    redacted(snapshot, original);
    expect(snapshot.pools.find((p) => p.id === poolId)).toMatchObject({ revision, policy });
    const reopened = await api.getPoolConfiguration({ poolId, revision });
    redacted(reopened, original);
    expect(reopened).toMatchObject({ revision, gatewayUrl: "https://gateway.example.test" });
    expect(Object.keys(reopened.credentials)).toHaveLength(0);
    expect(reopened.storedCredentials).toEqual(["apiKey"]);

    reopened.pool!.name = "Build jobs";
    const edited = await api.savePoolConfiguration(reopened);
    redacted(edited, original);
    const current = await api.getPoolConfiguration({ poolId, revision: edited.pools[0]!.revision });
    redacted(current, original);
    expect(current.revision).not.toBe(revision);
    expect(current.pool!.name).toBe("Build jobs");
    await checkSavedKey(api, current, original);

    const rotated = await api.savePoolConfiguration({ ...current, credentials: { apiKey: replacement } });
    redacted(rotated, original, replacement);
    const latest = await api.getPoolConfiguration({ poolId, revision: rotated.pools[0]!.revision });
    redacted(latest, original, replacement);
    expect(latest.revision).not.toBe(current.revision);
    await checkSavedKey(api, latest, replacement);
    expect((await api.listWorkerPools({})).leases).toHaveLength(0);
  } finally {
    await next.close();
  }
}, 15000);

test("a second owner cannot list, read or delete a pool even with its current revision", async () => {
  const file = join(tempDir("pool-owner-"), "gateway.sqlite");
  const master = randomBytes(32);
  const gw = await startSqliteTestGateway(file, master);
  let revision: string;
  let networkRevision: string;

  try {
    const bot = Bun.randomUUIDv7();
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
      INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(${bot},${gw.userId},'build','{"name":"Private builder"}','codex','native')`,
      ),
    );
    const input = await draft(gw.api, randomBytes(24).toString("hex"));
    input.pool!.allowAutomation = true;
    input.pool!.policy!.automation = create(ui.PoolAutomationSchema, {
      source: "copy",
      botApproval: "ask",
      botIds: [bot],
    });
    const saved = await gw.api.savePoolConfiguration(input);
    const clientSecret = "tskey-client-fixture-" + randomBytes(32).toString("hex");
    const oauth = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ access_token: "fixture" }));

    try {
      const setup = await gw.api.savePoolTailscale({ clientSecret });
      redacted(setup, clientSecret);
      networkRevision = setup.connectionDefaults!.tailscaleRevision;
      expect(networkRevision).toBeTruthy();

      const [row] = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{
              credentials: Uint8Array;
            }>`SELECT credentials FROM worker_pool_network WHERE owner_user_id=${gw.userId}`,
        ),
      );

      expect(Buffer.from(row!.credentials).includes(clientSecret)).toBe(false);
    } finally {
      oauth.mockRestore();
    }

    expect(saved.automationBots).toMatchObject([{ id: bot, name: "Private builder" }]);
    revision = saved.pools[0]!.revision;
  } finally {
    await gw.close();
  }

  const runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: master.toString("base64") });

  try {
    const other = await ensureDevUser(runtime, "other@example.test");
    const rpc = await startGatewayRpc(runtime, other, master, { sqlitePath: file });

    try {
      const snapshot = await rpc.api.listWorkerPools({});
      expect(snapshot.pools).toHaveLength(0);
      expect(snapshot.profiles).toHaveLength(0);
      expect(snapshot.automationBots).toHaveLength(0);
      expect(snapshot.connectionDefaults?.tailscaleRevision).toBe("");
      await rejected(rpc.api.savePoolTailscale({ revision: networkRevision, remove: true }));
      await rejected(rpc.api.getPoolConfiguration({ poolId, revision }));
      await rejected(rpc.api.deletePoolConfiguration({ poolId, revision }));
    } finally {
      await rpc.close();
    }
  } finally {
    await runtime.dispose();
  }
}, 15000);

test("a stopped lease protects the saved infrastructure while its owner can still update policy", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pool-stopped-"), "gateway.sqlite"), randomBytes(32));
  const { api, runtime } = gw;

  try {
    const input = await draft(api, randomBytes(24).toString("hex"));
    const saved = await api.savePoolConfiguration(input);
    const reference = { poolId, revision: saved.pools[0]!.revision };
    const current = await api.getPoolConfiguration(reference);
    const id = Bun.randomUUIDv7();
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
          INSERT INTO worker_pool_leases
            (id,owner_user_id,pool_id,template_hash,provider,profile_id,state,resource,created_ms,updated_ms)
          SELECT ${id},owner_user_id,pool_id,template_hash,'codex','agent','stopped','saved-disk',1,1
          FROM worker_pool_policies WHERE owner_user_id=${gw.userId} AND pool_id=${poolId}`,
      ),
    );
    const edit = { ...current, pool: { ...current.pool!, image: "canopy-new" } };
    await rejected(api.savePoolConfiguration(edit));
    await rejected(api.deletePoolConfiguration(reference));
    const previous = current.pool!.policy!;
    await rejected(api.saveWorkerPoolPolicy({ ...previous, maxRunning: 0 }));
    const updated = await api.saveWorkerPoolPolicy({ ...previous, monthlyUsd: 25 });
    await rejected(api.saveWorkerPoolPolicy(previous));
    expect(updated.leases.find((lease) => lease.id === id)).toMatchObject({ state: "stopped", error: "" });
    expect(updated.pools[0]!.revision).not.toBe(reference.revision);
    const latest = { poolId, revision: updated.pools[0]!.revision };
    expect((await api.getPoolConfiguration(latest)).pool).toMatchObject({ image, policy: { monthlyUsd: 25 } });

    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`UPDATE worker_pool_leases SET state='deleted' WHERE id=${id}`),
    );
    await rejected(api.savePoolConfiguration(edit));
    expect((await api.deletePoolConfiguration(latest)).pools).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 15000);

test("a transfer approved before a pool edit cannot be queued for the new destination", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const { api, workerId } = gw;

  try {
    const projectId = (await api.createProject({ name: "Build project" })).project!.id;
    const workspace = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!;
    const input = await draft(api, randomBytes(24).toString("hex"));
    input.pool!.policy!.enabled = true;
    const saved = await api.savePoolConfiguration(input);
    const poolRevision = saved.pools[0]!.revision;

    const request = {
      clientRequestId: Bun.randomUUIDv7(),
      projectId,
      sourceWorkspaceId: workspace.id,
      poolId,
      poolRevision,
      revision: "a".repeat(64),
    };

    const edit = await api.getPoolConfiguration({ poolId, revision: poolRevision });
    edit.pool!.image = "other-snapshot";
    const updated = await api.savePoolConfiguration(edit);
    await rejected(api.requestPoolWorker(request));
    await rejected(api.requestPoolWorker({ ...request, poolRevision: "" }));
    expect((await api.listWorkerPools({})).leases).toHaveLength(0);
    const current = await api.requestPoolWorker({ ...request, poolRevision: updated.pools[0]!.revision });
    expect(current.state).toBe("queued");
    await api.managePoolWorker({ id: current.id, action: "cancel" });
  } finally {
    await gw.close();
  }
}, 15000);

test("a confirmed trial on a disabled pool reserves one slot, enrolls with no project and removes the worker", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const { api } = gw;
  const client = createClient(WorkerEnrollmentService, createGrpcTransport({ baseUrl: gw.grpcUrl }));
  const destroyed: string[] = [];
  let enrolled = "";

  // The RPC fixture never starts the periodic sweep. Drive the same database with a fake provider.
  const pools = new WorkerPools(gw.core, [], () => ({
    async create(id) {
      return "trial-" + id;
    },
    async enroll(_, enrollmentToken) {
      const { workerId, workerCredential } = await client.enroll({
        enrollmentToken,
        host: { hostname: "trial", os: "linux", arch: "x64" },
      });

      await gw.connect(workerId, workerCredential);
      enrolled = workerId;
    },
    async destroy(resource) {
      destroyed.push(resource);
    },
    async inspect() {
      return "running";
    },
    async start() {
      throw new Error("Unexpected start");
    },
    async stop() {
      throw new Error("Unexpected stop");
    },
  }));

  try {
    const input = await draft(api, randomBytes(24).toString("hex"));
    input.pool!.policy!.monthlyUsd = 0.01;
    const saved = await api.savePoolConfiguration(input);
    const trialId = Bun.randomUUIDv7();
    await rejected(
      api.testPoolWorker({ poolId, revision: saved.pools[0]!.revision, clientRequestId: trialId, confirmed: true }),
    );
    const funded = await api.saveWorkerPoolPolicy({ ...saved.pools[0]!.policy!, monthlyUsd: 12 });
    const reference = { poolId, revision: funded.pools[0]!.revision };
    const request = { ...reference, clientRequestId: trialId, confirmed: true };
    await rejected(api.testPoolWorker({ ...request, confirmed: false }));
    expect((await api.listWorkerPools({})).leases).toHaveLength(0);
    const [trial, retry] = await Promise.all([api.testPoolWorker(request), api.testPoolWorker(request)]);
    expect(retry.id).toBe(trial.id);
    expect(trial).toMatchObject({ trial: true, projectId: "", sourceWorkspaceId: "", state: "creating" });
    await rejected(api.testPoolWorker({ ...request, clientRequestId: Bun.randomUUIDv7() }));
    await rejected(api.deletePoolConfiguration(reference));

    const final = await eventually(
      async () => {
        await pools.tick();

        return (await api.listWorkerPools({})).leases.find((lease) => lease.id === trial.id);
      },
      (lease) => lease?.state === "deleted" || lease?.state === "failed",
    );

    expect(enrolled).not.toBe("");
    expect(final).toMatchObject({ trial: true, workerId: enrolled, workspaceId: "", state: "deleted", error: "" });
    expect(destroyed).toEqual(["trial-" + trial.id]);
    expect(await pools.store.archived(enrolled)).toBe(true);
    expect((await api.testPoolWorker(request)).id).toBe(trial.id);
    const edit = await api.getPoolConfiguration(reference);
    edit.pool!.image = "other-snapshot";
    const updated = await api.savePoolConfiguration(edit);
    expect(updated.leases.some((lease) => lease.id === trial.id)).toBe(false);
    await rejected(api.testPoolWorker({ ...request, revision: updated.pools[0]!.revision }));
  } finally {
    await pools.stop();
    await gw.close();
  }
}, 15000);

test("invalid settings, credentials, policy and stale revisions cannot partially overwrite a managed pool", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pool-edit-"), "gateway.sqlite"), randomBytes(32));
  const { api } = gw;
  const apiKey = randomBytes(24).toString("hex");

  try {
    const input = await draft(api, apiKey);
    await rejected(api.savePoolConfiguration({ ...input, settings: { apiKey } }), apiKey);
    await rejected(api.savePoolConfiguration({ ...input, settings: { command: "/bin/false" } }), apiKey);
    expect((await api.listWorkerPools({})).pools).toHaveLength(0);

    const saved = await api.savePoolConfiguration(input);
    const reference = { poolId, revision: saved.pools[0]!.revision };
    const current = await api.getPoolConfiguration(reference);
    await rejected(api.savePoolConfiguration(input), apiKey);
    await rejected(api.savePoolConfiguration({ ...current, credentials: { apiKey: "" } }), apiKey);
    await rejected(
      api.savePoolConfiguration({
        ...current,
        infrastructure: "docker",
        pool: { ...current.pool!, driver: "docker", infrastructure: "docker", size: "" },
      }),
    );

    const edit = { ...current, pool: { ...current.pool!, name: "Changed" } };
    const invalid = { ...edit.pool, policy: { ...edit.pool.policy!, maxRunning: 0 } };
    await rejected(api.savePoolConfiguration({ ...edit, pool: invalid }));
    const unchanged = await api.getPoolConfiguration(reference);
    expect(unchanged.pool).toMatchObject({ name: "Build", policy });
    expect(unchanged.revision).toBe(reference.revision);

    const updated = await api.savePoolConfiguration(edit);
    await rejected(api.savePoolConfiguration(current));
    await rejected(api.deletePoolConfiguration(reference));
    const latest = { poolId, revision: updated.pools[0]!.revision };
    expect((await api.getPoolConfiguration(latest)).pool!.name).toBe("Changed");
    expect((await api.deletePoolConfiguration(latest)).pools).toHaveLength(0);

    const rows = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
        SELECT pool_id FROM worker_pool_configurations WHERE owner_user_id=${gw.userId}
        UNION ALL SELECT pool_id FROM worker_pool_policies WHERE owner_user_id=${gw.userId}`,
      ),
    );

    expect(rows).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 15000);

test("a queued SSH checkout binds the approved branch tip and keeps the key until cancellation", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const { api, workerId } = gw;

  try {
    const input = await draft(api, randomBytes(24).toString("hex"));
    input.pool!.policy!.enabled = true;
    const pool = (await api.savePoolConfiguration(input)).pools[0]!;
    const projectId = (await api.createProject({ name: "Remote project" })).project!.id;
    const sourceWorkspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;
    const repo = tempDir("git-queue-");
    git(repo, "init", "-q", "-b", "main");
    const gitHead = commit(repo);
    const key = await api.poolGit({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(repo, key.publicKey);

    try {
      const saved = await api.poolGit({
        projectId,
        action: "save",
        revision: key.revision,
        url: ssh.url,
        branch: "main",
        fingerprint: ssh.fingerprint,
      });

      const request = {
        projectId,
        sourceWorkspaceId,
        poolId,
        poolRevision: pool.revision,
        clientRequestId: Bun.randomUUIDv7(),
        gitHead,
        revision: saved.checkoutRevision,
      };

      expect(await failure(api.requestPoolWorker({ ...request, includeChanges: true }))).toContain("workspace copy");
      expect(await failure(api.requestPoolWorker({ ...request, revision: "a".repeat(64) }))).toContain(
        "Git settings changed",
      );
      const lease = await api.requestPoolWorker(request);
      expect(lease).toMatchObject({ state: "queued", gitHead, includeChanges: false });
      expect((await api.requestPoolWorker(request)).id).toBe(lease.id);
      const remove = { projectId, action: "delete", revision: saved.revision };
      expect(await failure(api.poolGit(remove))).toContain("pending clones");
      await api.managePoolWorker({ id: lease.id, action: "cancel" });
      expect((await api.poolGit(remove)).publicKey).toBe("");
      expect(await failure(api.requestPoolWorker({ ...request, clientRequestId: Bun.randomUUIDv7() }))).toContain(
        "Git settings changed",
      );
    } finally {
      await ssh.close();
    }
  } finally {
    await gw.close();
  }
}, 15000);
