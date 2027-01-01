import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { create, toBinary } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { DOCKER_POOL_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { Code, ConnectError } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
import { ed25519KeyPair } from "../../apps/gateway/src/core/ssh-keys.ts";
import { startScriptedSqliteTestGateway, startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import type { ScriptedTestGateway } from "./support/gateway.ts";
import { eventually } from "./support/scripted-worker.ts";

type Gateway = Pick<ScriptedTestGateway, "api" | "runtime" | "userId">;

const poolId = "build";
const image = "canopy-build:local";
const fingerprint = () => "SHA256:" + randomBytes(32).toString("base64").replace(/=$/, "");
const ssh = { dockerHost: "ssh", host: "build.example.test", user: "build", hostFingerprint: fingerprint() };

async function draft({ api }: Gateway) {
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

  return create(ui.PoolConfigurationSchema, {
    infrastructure: "docker",
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: poolId,
      name: "Build",
      driver: "docker",
      image,
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes: 60,
      provider: "codex",
      profileId: "agent",
      policy: { poolId, maxRunning: 1, idleMinutes: 15, retentionDays: 3, lifecycle: "suspend" },
    },
  });
}

async function rejected(call: Promise<ui.WorkerPoolsSnapshot | ui.PoolCheckResult>, reason: RegExp) {
  try {
    await call;
  } catch (cause) {
    const error = ConnectError.from(cause);
    expect(error.code).toBe(Code.FailedPrecondition);
    expect(reason.test(error.rawMessage)).toBe(true);
    expect(error.rawMessage.includes("-----BEGIN")).toBe(false);

    return;
  }

  throw new Error("The gateway accepted an invalid Docker host configuration");
}

async function saveAndOpen(
  { api, runtime, userId }: Gateway,
  input: ui.PoolConfiguration,
  target: string,
  expected = input.credentials,
) {
  const snapshot = await api.savePoolConfiguration(input);
  const pool = snapshot.pools.find((p) => p.id === poolId)!;
  const opened = await api.getPoolConfiguration({ poolId, revision: pool.revision });

  const [row] = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql<{ config: string; credentials: Uint8Array }>`
        SELECT config,credentials FROM worker_pool_configurations
        WHERE owner_user_id=${userId} AND pool_id=${poolId}`,
    ),
  );

  // Compare only booleans so a regression cannot print private keys in the test report.
  const publicData = Buffer.concat([
    toBinary(ui.WorkerPoolsSnapshotSchema, snapshot),
    toBinary(ui.PoolConfigurationSchema, opened),
    Buffer.from(row!.config),
  ]);

  expect(publicData.includes("-----BEGIN")).toBe(false);
  expect(Buffer.from(row!.credentials).includes("-----BEGIN")).toBe(false);
  expect(pool.dockerHost).toBe(input.settings["dockerHost"] ?? "gateway");
  expect(pool.dockerTarget).toBe(target);
  expect(Object.keys(opened.credentials)).toHaveLength(0);
  expect(opened.storedCredentials).toEqual(Object.keys(expected).sort());
  const stored = await runtime.runPromise(GatewayStore.use((s) => s.readPoolCredentials(userId, poolId, row!.config)));
  expect(isDeepStrictEqual(stored, expected)).toBe(true);

  return opened;
}

test("legacy Docker edits cannot reset an SSH destination or reuse its key after a connection change", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pool-ssh-"), "gateway.sqlite"), randomBytes(32));
  const save = gw.api.savePoolConfiguration;

  try {
    const local = await saveAndOpen(gw, await draft(gw), "");
    const credentials = { identity: ed25519KeyPair("").private };
    const remote = { ...local, settings: ssh, credentials };
    await rejected(save({ ...remote, settings: { ...ssh, hostFingerprint: fingerprint() + "=" } }), /connection/);
    await rejected(save({ ...remote, settings: { ...ssh, port: "65536" } }), /connection/);
    await rejected(save({ ...remote, credentials: { identity: ed25519KeyPair("").public } }), /SSH/);
    await rejected(save({ ...remote, credentials: { ...credentials, password: "unsupported" } }), /SSH/);

    if (process.platform === "win32") {
      await rejected(save(remote), /Linux or macOS/);

      return;
    }

    const target = "build@build.example.test:22";
    const saved = await saveAndOpen(gw, remote, target);
    expect(saved.settings).toEqual({ ...ssh, port: "22" });
    const current = await saveAndOpen(gw, { ...saved, pool: { ...saved.pool!, name: "Edited" } }, target, credentials);

    // Older clients can send neither the new summary fields nor a host selection.
    const legacy = {
      ...current,
      pool: { ...current.pool!, dockerHost: "", dockerTarget: "" },
      settings: {},
      storedCredentials: [],
    };

    await rejected(save(legacy), /different Docker host/);

    for (const change of [
      { host: "192.0.2.1" },
      { port: "2200" },
      { user: "ci" },
      { hostFingerprint: fingerprint() },
    ]) {
      await rejected(save({ ...current, settings: { ...ssh, ...change } }), /SSH private key/);
    }

    const moved = await saveAndOpen(
      gw,
      {
        ...current,
        settings: { ...ssh, host: "192.0.2.1", port: "2200" },
        credentials: { identity: ed25519KeyPair("").private },
      },
      "build@192.0.2.1:2200",
    );

    const reset = await saveAndOpen(gw, { ...moved, settings: { dockerHost: "gateway" } }, "");
    await rejected(save({ ...reset, settings: ssh }), /SSH private key/);
  } finally {
    await gw.close();
  }
}, 15000);

test("changing a Docker TLS endpoint or CA requires the complete client credentials", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pool-tls-"), "gateway.sqlite"), randomBytes(32));
  const save = gw.api.savePoolConfiguration;

  try {
    const client = await generateIdentity();
    const ca = await generateIdentity();
    const settings = { dockerHost: "tls", host: "2001:db8::1" };

    const credentials = {
      caCertificate: ca.certificate,
      clientCertificate: client.certificate,
      clientKey: client.privateKey,
    };

    const input = { ...(await draft(gw)), settings, credentials };
    await rejected(save({ ...input, credentials: { ...credentials, clientKey: ca.privateKey } }), /TLS/);
    await rejected(save({ ...input, credentials: { ...credentials, identity: "unsupported" } }), /TLS/);
    await rejected(save({ ...input, settings: { ...settings, host: "https://build.example.test" } }), /connection/);

    if (process.platform === "win32") {
      await rejected(save(input), /Linux or macOS/);

      return;
    }

    const target = "[2001:db8::1]:2376";
    const saved = await saveAndOpen(gw, input, target);
    const current = await saveAndOpen(gw, saved, target, credentials);
    const caCertificate = (await generateIdentity()).certificate;

    for (const change of [{ host: "build.example.test" }, { port: "2377" }]) {
      await rejected(
        save({
          ...current,
          settings: { ...settings, ...change },
          credentials: { clientCertificate: client.certificate, clientKey: client.privateKey },
        }),
        /TLS/,
      );
    }

    for (const partial of [{ clientKey: client.privateKey }, { clientCertificate: client.certificate }]) {
      await rejected(save({ ...current, credentials: { ...partial, caCertificate } }), /TLS/);
    }

    const rotated = await saveAndOpen(gw, { ...current, credentials: { ...credentials, caCertificate } }, target);
    await rejected(save({ ...rotated, settings: ssh }), /SSH private key/);
    await saveAndOpen(
      gw,
      { ...rotated, settings: ssh, credentials: { identity: ed25519KeyPair("").private } },
      "build@build.example.test:22",
    );
  } finally {
    await gw.close();
  }
}, 15000);

test("only an owned non-pool worker advertising Docker can receive a transient image probe", async () => {
  const capable = { hello: { capabilities: [DOCKER_POOL_CAPABILITY] } };
  const gw = await startScriptedSqliteTestGateway({ worker: capable });
  const { api, runtime, worker, workerId } = gw;

  try {
    const older = await gw.addWorker("Older");
    const oldWorker = await gw.connect(older.workerId, older.credential, "linux");
    const owner = await runtime.runPromise(GatewayStore.use((s) => s.ensureUser("other@example.test", "Other")));

    const foreign = await runtime.runPromise(
      GatewayStore.use((s) => s.addWorker({ name: "Other", ownerUserId: owner })),
    );

    const otherWorker = await gw.connect(foreign.workerId, foreign.credential, "linux", capable);
    const leased = await gw.addWorker("Leased");
    const poolWorker = await gw.connect(leased.workerId, leased.credential, "linux", capable);
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
      INSERT INTO worker_pool_leases
        (id,owner_user_id,pool_id,template_hash,provider,profile_id,worker_id,state,created_ms,updated_ms)
      VALUES (${Bun.randomUUIDv7()},${gw.userId},'previous','old','codex','agent',${leased.workerId},'deleted',1,1)`,
      ),
    );

    const draftConfig = await draft(gw);
    const snapshot = await api.listWorkerPools({});
    expect(snapshot.dockerHostsSupported).toBe(true);
    expect(snapshot.dockerRemoteUnavailable).toBe(process.platform === "win32");
    expect(snapshot.dockerWorkers).toHaveLength(1);
    expect(snapshot.dockerWorkers[0]).toMatchObject({ id: workerId, name: "laptop", online: true });

    for (const candidate of [older, foreign, leased]) {
      const request = { ...draftConfig, settings: { dockerHost: "worker", workerId: candidate.workerId } };
      await rejected(api.savePoolConfiguration(request), /permanent worker/);
      await rejected(api.checkPoolConfiguration(request), /permanent worker/);
    }

    for (const excluded of [oldWorker, otherWorker, poolWorker])
      expect(excluded.commands.some((command) => command.case === "dockerPool")).toBe(false);

    const prior =
      process.platform === "win32"
        ? draftConfig
        : await saveAndOpen(
            gw,
            {
              ...draftConfig,
              settings: ssh,
              credentials: { identity: ed25519KeyPair("").private },
            },
            "build@build.example.test:22",
          );

    const settings = { dockerHost: "worker", workerId };
    const current = await saveAndOpen(gw, { ...prior, settings }, workerId);
    expect(current.settings).toEqual(settings);

    const message = "Canopy reached Docker and found the local Linux image.";
    let persisted: boolean | undefined;
    worker.handlers.set("dockerPool", async (_, reply, commandId) => {
      if (!commandId) return reply(false);

      // Check while the probe is still pending, before a completed command could be cleaned up.
      const rows = await runtime.runPromise(
        SqlClient.SqlClient.use((sql) => sql`SELECT id FROM worker_commands WHERE id=${commandId}`),
      );

      persisted ||= rows.length > 0;
      reply(true, { dockerPool: { value: message } });
    });

    expect((await api.checkPoolConfiguration(current)).message).toBe(message);
    expect(persisted).toBe(false);
    const probes = worker.commands.filter((command) => command.case === "dockerPool");
    expect(probes.map(({ value }) => value.action)).toEqual(["probe"]);
    expect(probes[0]!.value.image).toBe(image);
    expect(Boolean(probes[0]!.value.token)).toBe(false);

    // Neither a success payload nor failure details may relay arbitrary host output to the client.
    const output = "-----BEGIN PRIVATE HOST OUTPUT-----";
    worker.handlers.set("dockerPool", (_, reply) => reply(true, { dockerPool: { value: output } }));
    await rejected(api.checkPoolConfiguration(current), /confirm the operation/);
    worker.handlers.set("dockerPool", (_, reply) =>
      reply(false, { errorCode: "DOCKER_POOL_PROBE_FAILED", errorMessage: output }),
    );
    await rejected(api.checkPoolConfiguration(current), /reach Docker/);
    worker.link.close();

    const offline = await eventually(
      () => api.listWorkerPools({}),
      (state) => state.dockerWorkers[0]?.online === false,
    );

    expect(offline.dockerWorkers[0]).toMatchObject({ id: workerId, online: false });
    expect(offline.leases.some((lease) => lease.poolId === poolId)).toBe(false);
    await rejected(api.checkPoolConfiguration(current), /offline/);

    // A reconnect without the capability invalidates the previously saved host.
    await gw.connect(workerId, gw.workerCredential, "linux");
    expect((await api.listWorkerPools({})).dockerWorkers).toHaveLength(0);
    await rejected(api.checkPoolConfiguration(current), /permanent worker/);
  } finally {
    await gw.close();
  }
}, 15000);
