import { afterAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { bffTarget } from "@canopy/domain/bff-target";
import { DESKTOP_SESSION_HEADER } from "../src/web-session.ts";
import { cpSync, copyFileSync, readFileSync, existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { Result } from "effect";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { AsyncChannel, startGrpcServer } from "@canopy/transport";
import { generateIdentity } from "../../gateway/src/computers/identity.ts";
import { tempDir } from "@canopy/testing";
import { DesktopRuntime, type RuntimePaths, type Secrets } from "../src/runtime/runtime.ts";
import { controllerEntry, runtimePaths } from "../src/runtime/launch.ts";
import { until } from "../src/runtime/process.ts";
import { postgresArchive, postgresRegistry } from "./postgres-fixture.ts";
import { pairDesktop, remoteWorkerDirectory, type DesktopClientCredential } from "../src/remote-client.ts";
import { parseLocalConfig } from "../../worker/src/config/local.ts";

const webToken = randomBytes(32).toString("hex");

const webFetch = (url: string, options: RequestInit = {}) =>
  fetch(url, {
    ...options,
    headers: { ...Object.fromEntries(new Headers(options.headers)), [DESKTOP_SESSION_HEADER]: webToken },
  });

const data = tempDir("canopy-desktop-local-");
const remoteData = tempDir("canopy-desktop-remote-");
const noWorkerData = tempDir("canopy-desktop-worker-unavailable-");
const source = process.env["CANOPY_DESKTOP_RUNTIME"] ?? resolve(import.meta.dir, "../build/runtime");
const runtime = tempDir("canopy-desktop-isolated-runtime-");
const available = existsSync(join(source, "canopy-gateway.js"));

if (available) cpSync(source, runtime, { recursive: true, dereference: false, verbatimSymlinks: true });

const sqlite =
  available && JSON.parse(readFileSync(join(runtime, "target.json"), "utf8")).databaseBootstrap === "sqlite-v1";

const fixture = available && !sqlite ? postgresArchive(tempDir("canopy-desktop-postgres-registry-")) : undefined;
const registry = await postgresRegistry(fixture?.bytes ?? Buffer.alloc(0));

afterAll(() => registry.close());

if (fixture) copyFileSync(fixture.manifest, join(runtime, "postgres.json"));

const guardianEnvironment = { ...process.env, NODE_ENV: "test", CANOPY_TEST_POSTGRES_REGISTRY: registry.registry };
const paths: RuntimePaths = runtimePaths(runtime);

const secrets = (): Secrets => ({
  databasePassword: randomBytes(32).toString("hex"),
  runtimeDatabasePassword: randomBytes(32).toString("hex"),
  secretsKey: randomBytes(32).toString("base64"),
  serviceToken: randomBytes(32).toString("hex"),
});

// The window's own form action passes SvelteKit's CSRF origin check (a validation failure, not a 403); a foreign origin does not.
async function formAction(origin: string, from = origin, proxyHeaders: Record<string, string> = {}) {
  const response = await webFetch(`${origin}/?/createThread`, {
    method: "POST",
    headers: { ...proxyHeaders, origin: from, accept: "application/json", "x-sveltekit-action": "true" },
    body: new URLSearchParams({ projectId: "" }),
  });

  return { status: response.status, body: await response.text() };
}

function gone(pid: number) {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);

    return false;
  } catch {
    return true;
  }
}

test.skipIf(!existsSync(paths.web))(
  "paired remote UI works without worker enrollment and unchanged saves preserve its processes",
  async () => {
    const directory = noWorkerData;
    const identity = await generateIdentity();
    const streamClosed = Promise.withResolvers<void>();

    const server = await startGrpcServer({
      tls: { cert: identity.certificate, key: identity.privateKey },
      routes: (router) =>
        router.service(ui.GatewayService, {
          async *watchOverview(_request, context) {
            const updates = new AsyncChannel<ui.OverviewUpdate>();
            const close = () => updates.close();
            context.signal.addEventListener("abort", close, { once: true });

            try {
              yield create(ui.OverviewUpdateSchema, {
                change: {
                  case: "mobileSnapshot",
                  value: { overview: create(ui.GetOverviewResponseSchema) },
                },
              });
              yield* updates;
            } finally {
              context.signal.removeEventListener("abort", close);
              streamClosed.resolve();
            }
          },
          getClientCapabilities: () => ({
            minProtocol: 1,
            maxProtocol: 1,
            methods: ui.GatewayService.methods.map((m) => m.name),
            gatewayRole: "server",
          }),
          getOverview: () => ({}),
          getSettings: () => ({}),
        }),
    });

    const enteringLocal = Promise.withResolvers<{
      gatewayUrl: string | undefined;
      bffMode: string | undefined;
      sleep: Promise<void>;
    }>();

    const desktop: DesktopRuntime = new DesktopRuntime(
      directory,
      paths,
      null,
      (status) => {
        if (status.mode === "local" && status.phase === "starting")
          enteringLocal.resolve({
            gatewayUrl: status.gatewayUrl,
            bffMode: bffTarget()?.target.mode,
            sleep: desktop.presence("sleeping"),
          });
      },
      undefined,
      webToken,
    );

    const client: DesktopClientCredential = {
      token: "test-desktop-client",
      deviceId: "test-device",
      fingerprint: identity.fingerprint,
      addresses: ["https://127.0.0.1:1", server.url],
    };

    try {
      await desktop.initialize(false);
      await desktop.configure({ mode: "remote", gatewayUrl: server.url }, client);
      expect(desktop.status).toMatchObject({ phase: "running", worker: "offline", webUrl: desktop.origin });
      expect(desktop.status.workerId).toBeUndefined();
      expect(desktop.pids).toHaveLength(0); // the UI and its BFF run in this process (runtime/web.ts)
      const pids = desktop.pids;
      const saved = statSync(join(directory, "desktop.json")).mtimeMs;
      const selected = desktop.status.configuration;

      if (selected?.mode !== "remote") throw new Error("Remote configuration was not saved");
      await desktop.configure({ ...selected, gatewayUrl: `${selected.gatewayUrl}/` }, client);
      await desktop.configure(selected);
      expect(desktop.pids).toEqual(pids);
      expect(statSync(join(directory, "desktop.json")).mtimeMs).toBe(saved);
      expect(await (await webFetch(`${desktop.origin}/api/gateway-capabilities`)).json()).toMatchObject({
        state: "ready",
        gatewayRole: "server",
        linkedComputers: false,
        localDesktop: false,
        remoteDesktop: true,
      });
      expect((await fetch(`${desktop.origin}/api/overview`)).status).toBe(403);
      const overview = await webFetch(`${desktop.origin}/api/overview`);
      expect(overview.ok).toBe(true);
      await overview.arrayBuffer();

      expect((await formAction(desktop.origin)).body).toContain("Choose a project");
      expect(existsSync(join(directory, "postgres"))).toBe(false);

      // The setup shell and power events outlive reconfiguration. No local client exists during or after this failure.
      const configured = desktop.configure({ mode: "local", allowNetwork: false, bindHost: "127.0.0.1" }).then(
        () => undefined,
        (cause: unknown) => cause,
      );

      const starting = await enteringLocal.promise;
      expect(starting.gatewayUrl).toBeUndefined();
      expect(starting.bffMode).toBe("offline");
      await starting.sleep;
      expect(await configured).toEqual(
        expect.objectContaining({ message: expect.stringContaining("Restore secrets.enc") }),
      );
      await streamClosed.promise;
      expect(desktop.status.phase).toBe("error");
      expect(() => desktop.client()).toThrow("local gateway is offline");
      await desktop.presence("shutting_down");
      expect(bffTarget()?.target.mode).toBe("offline");
    } finally {
      await desktop.stop();
      await server.close(0);
    }
  },
  30_000,
);

test.skipIf(!existsSync(paths.gateway))(
  "bundled stack: local enrollment, gRPC online, remote enrollment, restart durability and complete shutdown",
  async () => {
    const keys = secrets();
    let local = new DesktopRuntime(data, paths, keys, () => {}, registry, webToken);

    let remote = new DesktopRuntime(
      remoteData,
      { ...paths, postgres: "remote-must-not-read-postgres-manifest" },
      secrets(),
      () => {},
      registry,
      webToken,
    );

    const owned = new Set<number>();

    try {
      await local.initialize(false);
      expect(local.status).toMatchObject({ mode: null, phase: "setup" });
      await local.configure({ mode: "local", allowNetwork: false, bindHost: "127.0.0.1" });
      local.pids.forEach((pid) => owned.add(pid));
      expect(local.status.worker).toBe("online");
      expect(local.pids).toHaveLength(sqlite ? 2 : 3); // gateway + worker; older runtimes also supervise PostgreSQL

      if (sqlite) {
        expect(registry.ranges.length).toBe(0);
        expect(existsSync(join(data, "postgres"))).toBe(false);
      }

      const pidsBeforeSave = local.pids;
      const configBeforeSave = statSync(join(data, "desktop.json")).mtimeMs;
      await local.configure({ mode: "local", allowNetwork: false, bindHost: "127.0.0.1" });
      expect(local.pids).toEqual(pidsBeforeSave);
      expect(local.status.phase).toBe("running");
      expect(statSync(join(data, "desktop.json")).mtimeMs).toBe(configBeforeSave);
      const api = local.client();
      expect(await api.getClientCapabilities({})).toMatchObject({ gatewayRole: "desktop", linkedComputers: true });
      expect(await (await webFetch(`${local.origin}/api/gateway-capabilities`)).json()).toMatchObject({
        state: "ready",
        linkedComputers: true,
        localDesktop: true,
        remoteDesktop: false,
      });
      const online = (await api.getOverview({})).workers;
      expect(online.filter((worker) => worker.online)).toHaveLength(1);
      const workerId = online[0]!.id;
      expect(local.status.workerId).toBe(workerId);
      const localConfig = join(data, "local-worker", "worker.json");
      const readLocal = () => Result.getOrThrow(parseLocalConfig(readFileSync(localConfig, "utf8")));
      const bundled = readLocal();
      expect(bundled.gateway_url).toMatch(/^https:\/\/127\.0\.0\.1:/);
      expect(bundled.gateway_fingerprint).toMatch(/^[a-f0-9]{64}$/);

      if (!sqlite) {
        const port = readFileSync(join(data, "postgres/data/postmaster.pid"), "utf8").split("\n")[3]!.trim();

        const sql = new SQL(
          `postgres://canopy_runtime:${encodeURIComponent(keys.runtimeDatabasePassword)}@127.0.0.1:${port}/canopy`,
        );

        try {
          const flags = await sql`
            SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
            FROM pg_roles WHERE rolname = current_user
          `;

          expect(flags[0]).toMatchObject({
            rolsuper: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            rolbypassrls: false,
          });

          const peers = await sql`
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND usename = current_user AND pid <> pg_backend_pid()
          `;

          expect(peers.length).toBeGreaterThan(0);
        } finally {
          await sql.close();
        }
      }

      const project = (await api.createProject({ name: "Desktop persistence" })).project!;
      expect((await webFetch(local.status.webUrl!)).ok).toBe(true);
      expect((await formAction(local.status.webUrl!)).body).toContain("Choose a project");
      expect((await formAction(local.status.webUrl!, "http://attacker.example")).status).toBe(403);

      const token = (await api.createWorkerEnrollment({ name: "Remote desktop" })).token;
      await api.updateNetworkAccess({ action: "set_enabled", enabled: true });
      await remote.initialize(false);
      const beforeRemote = registry.ranges.length;
      const oldConfig = { mode: "remote" as const, gatewayUrl: local.status.gatewayUrl!, webUrl: local.status.webUrl! };
      writeFileSync(join(remoteData, "desktop.json"), JSON.stringify(oldConfig));
      await remote.configure({
        ...oldConfig,
        gatewayFingerprint: bundled.gateway_fingerprint!,
        enrollmentToken: token,
      });
      expect(remote.status.needsPairing).toBe(true);
      await until(async () => (await api.getOverview({})).workers.filter((worker) => worker.online).length === 2);
      const invitation = await api.createDesktopPairing({});
      const client = await pairDesktop(toJsonString(ui.CreateMobilePairingResponseSchema, invitation));
      const workerPath = join(remoteWorkerDirectory(remoteData, oldConfig), "worker.json");
      const readWorker = () => Result.getOrThrow(parseLocalConfig(readFileSync(workerPath, "utf8")));
      const workerBefore = readWorker();
      expect(remote.status.workerId).toBe(workerBefore.worker_id);
      // Pairing restarts the worker. Wait until it saves the new route so the restarted
      // worker connects on that route without another expected disconnect during the test.
      await until(async () => Boolean(readWorker().gateway_fallback));
      await remote.configure(oldConfig, client);
      const workerAfter = readWorker();
      expect(remote.status.workerId).toBe(workerBefore.worker_id);
      expect(
        workerAfter.worker_id === workerBefore.worker_id &&
          workerAfter.credential === workerBefore.credential &&
          workerAfter.data_dir === workerBefore.data_dir,
      ).toBe(true);
      const pairedConfig = remote.status.configuration!;
      const pairedPids = remote.pids;
      const savedAt = statSync(join(remoteData, "desktop.json")).mtimeMs;
      const migratedWorker = readFileSync(workerPath, "utf8");
      const workerSavedAt = statSync(workerPath).mtimeMs;
      await remote.configure(pairedConfig, client);
      expect(remote.pids).toEqual(pairedPids);
      expect(statSync(join(remoteData, "desktop.json")).mtimeMs).toBe(savedAt);
      expect(statSync(workerPath).mtimeMs).toBe(workerSavedAt);
      expect(readFileSync(workerPath, "utf8") === migratedWorker).toBe(true);
      expect(remote.status.webUrl).toBe(remote.origin);
      expect(remote.status.webUrl).not.toBe(local.status.webUrl);
      expect(await (await webFetch(`${remote.origin}/api/gateway-capabilities`)).json()).toMatchObject({
        state: "ready",
        linkedComputers: true,
        localDesktop: false,
        remoteDesktop: true,
      });
      expect((await webFetch(`${remote.origin}/api/overview`)).ok).toBe(true);
      expect(
        (await webFetch(`${remote.origin}/api/overview`, { headers: { origin: "https://attacker.invalid" } })).status,
      ).toBe(403);
      expect((await webFetch(`${remote.origin}/api/overview`, { headers: { host: "attacker.invalid" } })).status).toBe(
        403,
      );
      expect(registry.ranges.length).toBe(beforeRemote);
      expect(existsSync(join(remoteData, "postgres"))).toBe(false);
      expect(existsSync(join(remoteData, "gateway.sqlite.authority"))).toBe(false);
      remote.pids.forEach((pid) => owned.add(pid));
      expect(remote.pids).toHaveLength(1); // the worker; no gateway or DB, the frontend/BFF runs in this process
      await until(() => remote.drainWorker(true));
      expect(await remote.drainWorker(true)).toBe(true);
      await remote.drainWorker(false);
      expect((await formAction(remote.origin)).body).toContain("Choose a project");

      const proxyHeaders = {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "proxy.invalid",
        "x-forwarded-port": "443",
      };

      expect((await formAction(remote.origin, remote.origin, proxyHeaders)).body).toContain("Choose a project");
      expect((await formAction(remote.origin, local.origin)).status).toBe(403);
      let onlineWorkerIds: string[] = [];

      await until(async () => {
        const { workers } = await api.getOverview({});
        onlineWorkerIds = workers.filter((worker) => worker.online).map((worker) => worker.id);

        return onlineWorkerIds.length === 2;
      });
      expect(onlineWorkerIds.toSorted()).toEqual([workerId, workerBefore.worker_id].toSorted());
      const enrollment = await api.getWorkerSetup({});
      expect(enrollment.enrollments.filter((invite) => invite.usedAt)).toHaveLength(2);
      expect(readFileSync(join(remoteData, "desktop.json"), "utf8").includes(token)).toBe(false);

      const logs = readdirSync(join(data, "logs"))
        .map((name) => readFileSync(join(data, "logs", name), "utf8"))
        .join("\n");

      for (const key of [...Object.values(keys), webToken, token, client!.token])
        expect(logs.includes(key)).toBe(false);
      expect(readFileSync(join(remoteData, "desktop.json"), "utf8").includes(client!.token)).toBe(false);
      await remote.stop();
      await local.stop();

      for (const pid of owned) expect(gone(pid)).toBe(true);
      // Previous desktop releases saved a cleartext loopback endpoint without TLS material in the same enrollment.
      writeFileSync(
        localConfig,
        JSON.stringify({
          ...bundled,
          gateway_url: "http://127.0.0.1:1",
          gateway_certificate: undefined,
          gateway_fingerprint: undefined,
        }),
        { mode: 0o600 },
      );
      local = new DesktopRuntime(data, paths, keys, () => {}, registry, webToken);
      registry.offline(true);
      await local.initialize(false);
      expect(local.status).toMatchObject({ mode: "local", phase: "starting" });
      await local.restore();
      registry.offline(false);
      expect(registry.ranges.length).toBe(beforeRemote);
      local.pids.forEach((pid) => owned.add(pid));
      const restarted = await local.client().getOverview({});
      expect(local.status.workerId).toBe(workerId);
      expect(restarted.workers.find((worker) => worker.id === workerId)?.online).toBe(true);
      const upgraded = readLocal();
      expect(upgraded.credential === bundled.credential && upgraded.data_dir === bundled.data_dir).toBe(true);
      expect(upgraded.gateway_url).toBe(local.status.gatewayUrl!);
      expect(upgraded.gateway_fingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(upgraded.gateway_fingerprint !== bundled.gateway_fingerprint).toBe(true);
      expect(upgraded.gateway_fallback).toBeUndefined();
      expect(restarted.projects.some((candidate) => candidate.id === project.id)).toBe(true);

      if (!sqlite) {
        // Crash the tracked PostgreSQL parent: native stale PID validation and WAL recovery keep data.
        const postgresPid = Number(readFileSync(join(data, "postgres/data/postmaster.pid"), "utf8").split("\n")[0]);
        process.kill(postgresPid, "SIGKILL");
        await until(async () => {
          local.pids.forEach((pid) => owned.add(pid));

          return (await local.client().getOverview({})).projects.some((candidate) => candidate.id === project.id);
        }, 45_000);
        expect(Number(readFileSync(join(data, "postgres/data/postmaster.pid"), "utf8").split("\n")[0])).not.toBe(
          postgresPid,
        );
      }

      // The UI is not a child of the gateway: while the gateway restarts, the shell keeps answering and the BFF
      // reports the gateway as unavailable until it is back.
      if (process.platform !== "win32") {
        const gatewayPid = local.pids.find((pid) =>
          Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)])
            .stdout.toString()
            .includes("canopy-gateway.js"),
        );

        process.kill(gatewayPid!, "SIGKILL");
        let shellAnswered = 0;
        await until(async () => {
          if ((await webFetch(local.status.webUrl!)).ok) shellAnswered++;

          return (await webFetch(`${local.status.webUrl}/api/overview`)).ok && shellAnswered > 0;
        }, 30_000);
        local.pids.forEach((pid) => owned.add(pid));
        expect(shellAnswered).toBeGreaterThan(0);
      }

      await local.stop();
      remote = new DesktopRuntime(remoteData, paths, secrets(), () => {}, registry, webToken);
      await remote.initialize(false);
      expect(remote.status).toMatchObject({ mode: "remote", phase: "starting" });
      const reconnectStarted = performance.now();
      await remote.restore(client);
      expect(remote.status.workerId).toBe(workerBefore.worker_id);
      expect(remote.status.phase).toBe("running");
      expect(performance.now() - reconnectStarted).toBeLessThan(5000);
      expect(existsSync(join(remoteData, "postgres"))).toBe(false);
      expect(existsSync(join(remoteData, "gateway.sqlite.authority"))).toBe(false);
      expect((await webFetch(`${remote.origin}/desktop`)).ok).toBe(true);
      expect((await webFetch(remote.origin)).ok).toBe(true);
      expect((await webFetch(`${remote.origin}/api/overview`)).status).toBe(503);
      expect(await (await webFetch(`${remote.origin}/api/gateway-capabilities`)).json()).toMatchObject({
        state: "unavailable",
        localDesktop: false,
        remoteDesktop: true,
      });
      remote.pids.forEach((pid) => owned.add(pid));
    } finally {
      registry.offline(false);
      await remote.stop();
      await local.stop();
    }

    for (const pid of owned) expect(gone(pid)).toBe(true);
  },
  180_000,
);

test.skipIf(!existsSync(paths.web))(
  "failed restoration preserves saved mode and configuration for startup recovery",
  async () => {
    const directory = tempDir("canopy-desktop-startup-failure-");
    const saved = JSON.stringify({ mode: "local", allowNetwork: false, bindHost: "127.0.0.1" });
    writeFileSync(join(directory, "desktop.json"), saved);

    const desktop = new DesktopRuntime(
      directory,
      { ...paths, gateway: join(directory, "missing-runtime", "gateway.js") },
      secrets(),
    );

    try {
      await desktop.initialize(false);
      expect(desktop.status).toMatchObject({ mode: "local", phase: "starting" });
      await desktop.restore();
      expect(desktop.status).toMatchObject({ mode: "local", phase: "error", worker: "offline" });
      expect(desktop.status.error).toBeTruthy();
      expect(readFileSync(join(directory, "desktop.json"), "utf8")).toBe(saved);
      expect(desktop.pids).toHaveLength(0);
    } finally {
      await desktop.stop();
    }
  },
);

test.skipIf(!existsSync(paths.gateway))(
  "guardian closes its owned process groups when the Electron pipe disappears",
  async () => {
    const directory = tempDir("canopy-desktop-guardian-");
    const child = spawn(paths.bun, [controllerEntry(runtime)], { stdio: "pipe", env: guardianEnvironment });
    const exited = once(child, "exit");

    const replies = new Map<
      number,
      (message: { result?: { pids: number[]; origin?: string }; error?: string }) => void
    >();

    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      const message = JSON.parse(line);

      if (message.id) replies.get(message.id)?.(message);
    });

    async function request(id: number, action: string, args: import("../src/controller.ts").ControllerArguments) {
      const reply = new Promise<{ pids: number[]; origin?: string }>((resolveReply, reject) => {
        const timer = setTimeout(() => reject(new Error("Guardian RPC timed out")), 90_000);
        replies.set(id, (message) => {
          clearTimeout(timer);
          replies.delete(id);

          if (message.error) reject(new Error(message.error));
          else resolveReply(message.result!);
        });
      });

      child.stdin.write(JSON.stringify({ id, action, ...args }) + "\n");

      return reply;
    }

    let pids: number[] = [];

    try {
      const { origin } = await request(1, "initialize", { directory, paths, secrets: secrets(), webToken });
      // The web runs in the controller: a failed unary BFF call must go to the `web` log and never onto stdout, the
      // protocol pipe the next replies come through. Overview now uses a stream, so it does not exercise unary
      // failure logging on its own.
      expect((await webFetch(`${origin}/api/overview`)).ok).toBe(false);
      expect((await webFetch(`${origin}/api/providers`)).ok).toBe(false);
      pids = (
        await request(2, "configure", { configuration: { mode: "local", allowNetwork: false, bindHost: "127.0.0.1" } })
      ).pids;
      expect(pids).toHaveLength(sqlite ? 2 : 3);
      expect(readFileSync(join(directory, "logs", "web.log"), "utf8")).toContain("gateway call failed");
      const savedAt = statSync(join(directory, "desktop.json")).mtimeMs;
      expect((await request(3, "configure", { configuration: { mode: "local" } })).pids).toEqual(pids);
      expect(statSync(join(directory, "desktop.json")).mtimeMs).toBe(savedAt);
      child.stdin.destroy(); // Same EOF the guardian receives after an Electron crash.
      await exited;
      expect(child.exitCode).toBe(0);

      for (const pid of pids) expect(gone(pid)).toBe(true);
    } finally {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await exited;
      }

      lines.close();
    }
  },
  120_000,
);

test.skipIf(!available || sqlite)(
  "a postmaster orphaned by a killed guardian is stopped on the next start, so only one runs",
  async () => {
    const directory = tempDir("canopy-desktop-orphan-");
    const keys = secrets();

    const guardian = () => {
      const child = spawn(paths.bun, [controllerEntry(runtime)], { stdio: "pipe", env: guardianEnvironment });
      const replies = new Map<number, (message: { result?: { pids: number[] }; error?: string }) => void>();
      createInterface({ input: child.stdout }).on("line", (line) => {
        const message = JSON.parse(line);

        if (message.id) replies.get(message.id)?.(message);
      });

      const request = (id: number, action: string, args: import("../src/controller.ts").ControllerArguments) =>
        new Promise<{ pids: number[] }>((resolveReply, reject) => {
          const timer = setTimeout(() => reject(new Error("Guardian RPC timed out")), 90_000);
          replies.set(id, (message) => {
            clearTimeout(timer);

            if (message.error) reject(new Error(message.error));
            else resolveReply(message.result!);
          });
          child.stdin.write(JSON.stringify({ id, action, ...args }) + "\n");
        });

      return {
        child,
        exited: once(child, "exit"),
        start: async () => {
          await request(1, "initialize", { directory, paths, secrets: keys, webToken });

          return (
            await request(2, "configure", {
              configuration: { mode: "local", allowNetwork: false, bindHost: "127.0.0.1" },
            })
          ).pids;
        },
      };
    };

    const postmaster = () =>
      Number(readFileSync(join(directory, "postgres", "data", "postmaster.pid"), "utf8").split("\n")[0]);

    const first = guardian();
    const orphaned = await first.start();
    const orphan = postmaster();
    first.child.kill("SIGKILL"); // kill -9 / OOM: no cleanup code runs in the guardian.
    await first.exited;
    expect(gone(orphan)).toBe(false); // postgres does not watch its parent: it survives until the next start.
    const second = guardian();
    let current = 0;

    try {
      const pids = await second.start();
      current = postmaster();
      expect(gone(orphan)).toBe(true);
      expect(pids).toContain(current);
    } finally {
      second.child.stdin.end();
      await second.exited;
    }

    // A clean quit stops it and removes the lock.
    expect(gone(current)).toBe(true);
    expect(existsSync(join(directory, "postgres", "data", "postmaster.pid"))).toBe(false);
    // The killed guardian's other sidecars stop on their own (stdin EOF), and none keeps writing to its data.
    await until(async () => orphaned.every(gone), 30_000);
  },
  240_000,
);
