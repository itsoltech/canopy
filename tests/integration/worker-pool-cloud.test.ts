import { expect, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import { Server, utils } from "ssh2";
import { ui } from "@canopy/contracts";
import { newConfiguration, selectInfrastructure, submission } from "@canopy/domain/pool-editor";
import { tempDir } from "@canopy/testing";
import { createGrpcClientTransport } from "@canopy/transport";
import { enrollWorker } from "@canopy/transport/worker-enrollment";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
import { ed25519KeyPair } from "../../apps/gateway/src/core/ssh-keys.ts";
import { userData } from "../../apps/gateway/src/worker-pools/drivers/cloud/guest.ts";
import { allocations, type Allocation } from "../../apps/gateway/src/worker-pools/drivers/cloud/identity.ts";
import { authenticateSsh } from "../../apps/gateway/src/worker-pools/drivers/cloud/ssh.ts";
import { templateHash } from "../../apps/gateway/src/worker-pools/store.ts";
import { failure } from "./support/gateway.ts";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";

const address = "127.0.0.1";
const secret = () => randomBytes(32).toString("hex");

async function save(gw: Awaited<ReturnType<typeof startSqliteTestGateway>>, id: "hetzner" | "ec2") {
  const snapshot = await gw.api.listWorkerPools({});
  const config = newConfiguration(snapshot);
  selectInfrastructure(config, id, snapshot);
  const pool = config.pool!;
  pool.name = pool.id = id;
  pool.policy!.monthlyUsd = 15;
  config.credentials = id === "ec2" ? { accessKeyId: secret(), secretAccessKey: secret() } : { apiKey: secret() };
  const saved = await gw.api.savePoolConfiguration(submission(config, true, snapshot));
  const revision = saved.pools.find((p) => p.id === id)!.revision;
  const reopened = await gw.api.getPoolConfiguration({ poolId: id, revision });
  expect(reopened.credentials).toEqual({});
  expect(reopened.storedCredentials).toEqual(Object.keys(config.credentials).sort());
  expect(reopened.connectionMode).toBe("tunnel");
  expect(reopened.gatewayUrl).toBe("https://127.0.0.1:9443");
  const { template, access } = await gw.core.workerPools.catalog.resolve(id);
  expect(template.command).toBe("");
  expect(template.image).toBe("canopy:auto");
  expect(access?.builtin).toBe(true);

  for (const [field, key] of Object.entries(config.credentials)) {
    expect(JSON.stringify([saved, reopened]).includes(key)).toBe(false);
    expect(access?.credentials[field] === key).toBe(true);
  }

  return { template, reopened };
}

test("a fresh gateway accepts both automatic VM presets but cannot redirect their tunnel or silently change network mode", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("pools-"), "gateway.sqlite"), randomBytes(32));

  try {
    const { adapters } = await gw.api.listWorkerPools({});

    for (const id of ["cloud-auto", "hetzner", "ec2", "kubernetes", "daytona", "e2b", "proxmox"])
      expect(adapters).toContain(id);

    for (const id of ["ec2", "hetzner"] as const) {
      const { reopened } = await save(gw, id);
      expect(reopened.settings).toEqual(id === "ec2" ? { region: "eu-central-1" } : { location: "nbg1" });
      expect(reopened.pool!.size).toBe(id === "ec2" ? "t3.medium" : "cpx22");
      reopened.gatewayUrl = "https://elsewhere.example.test";
      expect(await failure(gw.api.savePoolConfiguration(reopened))).toContain("built-in connection");
      reopened.connectionMode = "direct";
      reopened.pool!.image = id === "ec2" ? "ami-12345678901234567" : "123";
      expect(await failure(gw.api.savePoolConfiguration(reopened))).toContain("Create a new pool");
    }
  } finally {
    await gw.close();
  }
}, 15000);

test("an existing operator pool keeps its executable and never hands its credentials to the built-in driver", async () => {
  const dir = tempDir("pool-operator-");
  const command = join(dir, "cloud-adapter");
  const original = process.env["CANOPY_POOL_ADAPTER_DIR"];
  const gw = await startSqliteTestGateway(join(dir, "gateway.sqlite"), randomBytes(32));
  const { store, catalog } = gw.core.workerPools;

  try {
    process.env["CANOPY_POOL_ADAPTER_DIR"] = dir;
    const snapshot = await gw.api.listWorkerPools({});
    const draft = newConfiguration(snapshot);
    selectInfrastructure(draft, "e2b", snapshot);
    const pool = draft.pool!;
    pool.id = pool.name = "private";
    pool.image = "privateimage";
    pool.hourlyUsd = 0.1;
    pool.policy!.monthlyUsd = 15;
    draft.settings = { build: "build-id" };
    draft.credentials = { apiKey: secret() };
    const saved = await gw.api.savePoolConfiguration(submission(draft, true, snapshot));
    const { template } = await catalog.resolve(pool.id);
    // The pre-upgrade record uses the same public settings and encrypted credentials,
    // but its immutable template hash includes the operator's executable path.
    const hash = templateHash({ ...template, command });
    await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE worker_pool_policies SET template_hash=${hash}
      WHERE owner_user_id=${store.owner} AND pool_id=${pool.id}`,
      ),
    );
    const edit = await gw.api.getPoolConfiguration({ poolId: pool.id, revision: saved.pools[0]!.revision });
    expect(await failure(gw.api.savePoolConfiguration(edit))).toContain("Restore the original adapter");
    writeFileSync(command, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
    const updated = await gw.api.savePoolConfiguration(edit);
    expect(updated.pools[0]!.revision).not.toBe(edit.revision);
    const restored = await catalog.resolve(pool.id);
    expect(restored.template.command).toBe(command);
    expect(restored.access?.builtin).toBeUndefined();
    expect(restored.access?.credentials["apiKey"] === draft.credentials["apiKey"]).toBe(true);
  } finally {
    if (original === undefined) delete process.env["CANOPY_POOL_ADAPTER_DIR"];
    else process.env["CANOPY_POOL_ADAPTER_DIR"] = original;
    await gw.close();
  }
}, 15000);

// Simulate the VM's sshd. Each connection on the fake VM's ephemeral port travels
// over an actual SSH remote forward to the real, isolated worker gRPC listener.
async function machine(value: Allocation) {
  const hostKey = ed25519KeyPair("");
  const key = utils.parseKey(value.publicKey);

  if (key instanceof Error) throw key;
  const host = hostKey.public.split(" ")[1]!;
  const proof = createHmac("sha256", Buffer.from(value.proof, "hex")).update(host).digest("hex");
  const sockets = new Set<Socket>();
  const remote = createServer();

  const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (auth) => {
      if (
        auth.method === "publickey" &&
        auth.username === "root" &&
        key.getPublicSSH().equals(auth.key.data) &&
        (!auth.signature || (auth.blob && key.verify(auth.blob, auth.signature, auth.hashAlgo) === true))
      )
        auth.accept();
      else auth.reject(["publickey"]);
    });
    client.on("session", (open) =>
      open().on("exec", (accept, reject, request) => {
        if (request.command !== "identity") return reject();
        const stream = accept();
        stream.resume();
        stream.on("end", () => {
          stream.write(proof);
          stream.exit(0);
          stream.end();
        });
      }),
    );
    client.on("request", (accept, reject, name, info) => {
      if (name !== "tcpip-forward" || info.bindAddr !== address || info.bindPort !== 9443) return reject?.();
      remote.on("connection", (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        client.forwardOut(address, 9443, address, socket.remotePort!, (err, channel) => {
          if (err) return socket.destroy();
          channel.on("error", () => socket.destroy());
          socket.on("error", () => channel.destroy());
          channel.pipe(socket);
          socket.pipe(channel);

          return;
        });
      });
      accept?.();
    });
  });

  const ready = Promise.all([once(server, "listening"), once(remote, "listening")]);
  server.listen(0, address);
  remote.listen(0, address);
  await ready;
  // SAFETY: both servers are listening on TCP loopback addresses.
  const port = (server.address() as AddressInfo).port;
  // SAFETY: listening on a TCP loopback address guarantees AddressInfo.
  const target = remote.address() as AddressInfo;

  return {
    host,
    port,
    gateway: "https://" + address + ":" + target.port,
    close() {
      for (const socket of sockets) socket.destroy();
      remote.close();
      server.close();
    },
  };
}

test("only the verified VM can reach the pinned worker API through SSH after reopening its encrypted reservation", async () => {
  const dir = tempDir("pool-tunnel-");
  const file = join(dir, "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await startSqliteTestGateway(file, key);
  const id = Bun.randomUUIDv7();

  const resource = await (async () => {
    try {
      const { template } = await save(gw, "hetzner");

      return await allocations(gw.core.workerPools.store, template).reserve(id, {});
    } finally {
      await gw.close();
    }
  })();

  const next = await startSqliteTestGateway(file, key);
  const { store, catalog } = next.core.workerPools;
  const { tunnels } = store;
  tunnels.admission = (next) => next;

  try {
    const { template } = await catalog.resolve("hetzner");
    const records = allocations(store, template);
    const value = await records.open(resource);
    const data = userData(value, template.ttlMinutes);

    for (const field of [value.privateKey, value.tlsKey, value.proof]) expect(resource.includes(field)).toBe(false);
    expect(data.includes("PRIVATE KEY")).toBe(false);
    expect(data.includes(value.publicKey)).toBe(true);
    expect(
      await failure(allocations(store, { ...template, generation: Bun.randomUUIDv7() }).open(resource)),
    ).toBeTruthy();
    const vm = await machine(value);

    try {
      const signal = AbortSignal.timeout(8000);
      expect(await failure(authenticateSsh({ ...value, proof: secret() }, address, vm.port, signal))).toContain(
        "host proof",
      );
      expect(await failure(authenticateSsh({ ...value, host: "different" }, address, vm.port, signal))).toContain(
        "SSH session",
      );
      const first = await authenticateSsh(value, address, vm.port, signal);
      first.client.destroy();
      expect(first.host).toBe(vm.host);
      const owned = await records.open(await records.seal({ ...value, host: first.host, server: "123" }));
      const { client } = await authenticateSsh(owned, address, vm.port, signal);
      await tunnels.attach(owned, client, signal);
      const { token } = await next.core.workers.create("Cloud");

      const config = await enrollWorker({
        gateway: vm.gateway,
        token,
        configPath: join(dir, "worker.json"),
        fingerprint: value.fingerprint,
        fixedRoute: true,
      });

      expect(config.fixed_route).toBe(true);
      expect(config.worker_id.length).toBeGreaterThan(0);

      const api = createClient(
        ui.GatewayService,
        createGrpcClientTransport({ baseUrl: vm.gateway, ca: value.certificate, fingerprint: value.fingerprint }),
      );

      const code = await api.listWorkerPools({}, { timeoutMs: 3000 }).then(
        () => 0,
        (error) => ConnectError.from(error).code,
      );

      expect(code).toBe(Code.Unimplemented);
    } finally {
      await tunnels.shutdown();
      vm.close();
    }
  } finally {
    await next.close();
  }
}, 20000);
