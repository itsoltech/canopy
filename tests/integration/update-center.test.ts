import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, createClient } from "@connectrpc/connect";
import { createHash, randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliInstallMethod, CliToolSchema, CliToolsReportSchema, Provider, ui, update } from "@canopy/contracts";
import { CLI_INSTALL_UPGRADE_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { bulkUpdatesAvailable, externalUpdatesAvailable } from "@canopy/domain/release/update-plan";
import { tempDirs } from "@canopy/testing";
import { createGrpcClientTransport } from "@canopy/transport";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { readUpdateRecord, type ReleaseManifest } from "@canopy/updater";
import { canonicalTime } from "../../apps/gateway/src/sql-values.ts";
import { UpdateRunStore } from "../../apps/gateway/src/updates/run-store.ts";
import { UpdateCenter } from "../../apps/gateway/src/updates/center.ts";
import { updatesSnapshot } from "../../apps/gateway/src/updates/center-composition.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";

const tempDir = tempDirs();
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

async function fixture(kind: "binary" | "docker" = "binary", version = "2.0.0", idle?: () => Promise<boolean>) {
  const directory = tempDir("canopy-update-center-");
  const binary = join(directory, "gateway");
  await writeFile(binary, "old gateway", { mode: 0o700 });
  const bytes = "new gateway and worker fixture";
  const hash = createHash("sha256").update(bytes).digest("hex");
  const gatewayOs = process.platform === "darwin" ? "darwin" : "linux";
  const gatewayArch = process.arch === "arm64" ? "arm64" : "x64";

  const manifest: ReleaseManifest = {
    schema: 1,
    version: "2.0.0",
    channel: "stable",
    commit: "abcdef0",
    published_at: "2026-11-04T00:00:00Z",
    protocol: { worker_link: 1, update: 1 },
    assets: (
      [
        { app: "gateway", os: gatewayOs, arch: gatewayArch },
        { app: "worker", os: "linux", arch: "x64" },
      ] as const
    ).map(({ app, os, arch }) => ({
      app,
      os,
      arch,
      name: `canopy-${app}-${os}-${arch}`,
      url: "https://releases.fixture/binary",
      sha256: hash,
      size: bytes.length,
    })),
  };

  const release = {
    tag_name: "v2.0.0",
    draft: false,
    prerelease: false,
    assets: [{ name: "manifest.json", browser_download_url: "https://releases.fixture/manifest" }],
  };

  const registry = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ latest: "2.0.0", version: "2.0.0" }),
  });

  cleanups.push(() => {
    registry.stop(true);
  });
  let restarted = false;
  let downloads = 0;

  const file = join(directory, "gateway.sqlite");
  const key = randomBytes(32);

  const open = (previous?: ScriptedTestGateway) =>
    openScriptedSqliteTestGateway(
      file,
      key,
      {
        updates: {
          sqlite: true,
          kind,
          version,
          binaryPath: binary,
          cacheDir: join(directory, "cache"),
          ...(idle && { idle }),
          restart: async () => {
            restarted = true;
          },
          source: {
            baseUrl: "https://releases.fixture",
            fetch: async (input) => {
              const path = new URL(String(input)).pathname;

              if (path === "/binary") {
                downloads++;

                return new Response(bytes);
              }

              if (path.startsWith("/manifest"))
                return Response.json({ ...manifest, version: path.slice("/manifest/".length) || manifest.version });

              if (path.includes("/tags/")) {
                const requestedVersion = path.split("/tags/v")[1] || manifest.version;

                return Response.json({
                  ...release,
                  tag_name: `v${requestedVersion}`,
                  assets: [
                    {
                      name: "manifest.json",
                      browser_download_url: `https://releases.fixture/manifest/${requestedVersion}`,
                    },
                  ],
                });
              }

              return Response.json([release]);
            },
          },
        },
        cliLatest: {
          sources: {
            claude: `${registry.url}`,
            codex: `${registry.url}`,
            grok: `${registry.url}`,
            antigravity: `${registry.url}`,
          },
          allowHttpForTests: true,
        },
        worker: { hello: { capabilities: ["cli_install", CLI_INSTALL_UPGRADE_ONLY_CAPABILITY] } },
      },
      previous,
    );

  const first = await connectUpdates(await open());

  return {
    ...first,
    restarted: () => restarted,
    downloads: () => downloads,
    async replaceGateway() {
      await first.close();

      return connectUpdates(await open(first.gateway));
    },
  };
}

async function connectUpdates(gateway: ScriptedTestGateway) {
  const abort = new AbortController();
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    abort.abort();
    gateway.core.updateCenter.stop();
    gateway.core.updates.close();
    await gateway.close();
  };

  cleanups.push(close);
  await gateway.core.updates.start();
  await gateway.core.updates.check();
  await gateway.core.cli.latest.refresh();
  await cliReport(gateway, "1.0.0");
  const client = createClient(update.UpdateService, createGrpcClientTransport({ baseUrl: gateway.grpcUrl }));
  const headers = { authorization: `Bearer ${gateway.workerCredential}` };

  const hello = {
    workerId: gateway.workerId,
    version: "1.0.0",
    installKind: "binary",
    os: "linux",
    arch: "x64",
    minWorkerLinkProtocol: 1,
    workerLinkProtocol: 1,
  };

  const iterator = client.watch(hello, { headers, signal: abort.signal })[Symbol.asyncIterator]();
  const opened = await iterator.next();
  expect(opened.value?.gateway?.healthy).toBe(true);

  return { gateway, client, headers, hello, iterator, close };
}

function cliReport(gateway: ScriptedTestGateway, version: string) {
  const tool = create(CliToolSchema, {
    provider: Provider.CLAUDE,
    method: CliInstallMethod.NATIVE,
    version,
    installable: true,
  });

  return gateway.core.cli.report(
    gateway.core.link.connections.get(gateway.workerId)!,
    create(CliToolsReportSchema, {
      os: "linux",
      arch: "x64",
      tools: [tool],
    }),
  );
}

async function workerCommand(f: Awaited<ReturnType<typeof connectUpdates>>, center = f.gateway.core.updateCenter) {
  let event = await f.iterator.next();

  while (!event.value?.command) {
    if (event.done) throw new Error("The worker update stream ended before sending a command");
    event = await f.iterator.next();
  }

  // Finish the bulk launch before simulating a result; Hello and bulk must share the durable command.
  await center.tick();
  const stored = (await f.gateway.core.updates.options.persistence.workers()).find((w) => w.id === f.gateway.workerId);
  expect(stored?.command?.id).toBe(event.value.command.id);

  return event.value.command;
}

function externalCliReport(gateway: ScriptedTestGateway) {
  return gateway.core.cli.report(
    gateway.core.link.connections.get(gateway.workerId)!,
    create(CliToolsReportSchema, {
      os: "linux",
      arch: "x64",
      tools: [
        { provider: Provider.CLAUDE, method: CliInstallMethod.ASDF, version: "1.0.0", installable: true },
        {
          provider: Provider.CODEX,
          method: CliInstallMethod.HOMEBREW,
          version: "1.0.0",
          installable: true,
          manualCommand: "brew upgrade codex",
        },
        { provider: Provider.GROK, method: CliInstallMethod.YARN, version: "1.0.0", installable: true },
      ],
    }),
  );
}

describe("ordered update all through SQLite gateway and worker gRPC", () => {
  test("a recreated gateway resumes the same worker run without updating the advertised CLI", async () => {
    const f = await fixture();
    const started = await f.gateway.api.manageUpdates({ action: "update_all" });
    const settingsVersion = (await f.gateway.api.getSettings({})).user!.version;
    expect(started.cliWorkers.find((worker) => worker.id === f.gateway.workerId)?.cliTools[0]?.updateAvailable).toBe(
      true,
    );
    expect(started.run?.steps.map((s) => s.kind)).toEqual(["worker"]);
    const command = await workerCommand(f);
    expect(command.version).toBe("2.0.0");
    await f.gateway.core.updateCenter.tick();
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);
    const next = await f.replaceGateway();
    const restored = (await next.gateway.api.getUpdates({})).run;
    expect(restored).toMatchObject({ id: started.run!.id, state: "running" });
    expect((await workerCommand(next)).id).toBe(command.id);
    await next.client.report(
      { workerId: next.gateway.workerId, commandId: command.id, state: "succeeded", version: "2.0.0" },
      { headers: next.headers },
    );
    await next.client.check({ ...next.hello, version: "2.0.0" }, { headers: next.headers });
    await next.gateway.core.updateCenter.tick();
    await next.gateway.core.updateCenter.tick();
    expect(next.gateway.worker.commands.filter((c) => c.case === "installCli")).toHaveLength(0);
    await next.gateway.api.updateUserSettings({ expectedVersion: settingsVersion, timezone: "Europe/Warsaw" });
    expect((await next.gateway.api.getUpdates({})).run).toMatchObject({ id: started.run!.id, state: "succeeded" });
  });

  test("update progress is pushed to overview subscribers, and an idle stream gets no notices", async () => {
    const f = await fixture();
    const abort = new AbortController();
    const updates: ui.OverviewUpdate[] = [];

    const reading = (async () => {
      for await (const update of f.gateway.api.watchOverview({}, { signal: abort.signal })) updates.push(update);
    })().catch(() => {});

    try {
      const feeds = await eventually(async () => updates.find((u) => u.change.case === "feeds"), Boolean, 5000);
      expect(feeds?.change.case === "feeds" && feeds.change.value.pushed).toContain("updates");
      await Bun.sleep(1000);
      expect(updates.filter((u) => u.change.case === "updatesChanged")).toEqual([]);

      await f.gateway.api.manageUpdates({ action: "update_all" });
      await workerCommand(f);
      expect(await eventually(async () => updates.some((u) => u.change.case === "updatesChanged"), Boolean, 3000)).toBe(
        true,
      );
    } finally {
      abort.abort();
      await reading;
    }
  });

  test("a worker failure records the reason and sends no CLI command", async () => {
    const f = await fixture();
    await f.gateway.api.manageUpdates({ action: "update_all" });
    const command = await workerCommand(f);
    await f.client.report(
      {
        workerId: f.gateway.workerId,
        commandId: command.id,
        state: "failed",
        version: "2.0.0",
        reason: "SHA-256 mismatch; previous binary retained",
      },
      { headers: f.headers },
    );

    const run = await eventually(
      async () => {
        await f.gateway.core.updateCenter.tick();

        return (await f.gateway.api.getUpdates({})).run;
      },
      (run) => run?.state !== "running",
      5000,
    );

    expect(run?.state).toBe("failed");
    expect(run?.steps[0]?.reason).toContain("SHA-256 mismatch");
    expect(run?.steps).toHaveLength(1);
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);

    await f.client.check({ ...f.hello, version: "2.0.0" }, { headers: f.headers });
    const resolved = (await f.gateway.api.getUpdates({})).run;
    expect(resolved).toMatchObject({ id: run!.id, state: "succeeded", reason: "" });
    expect(resolved?.steps[0]?.state).toBe("succeeded");
  });

  test("a remote app and an unrelated binary worker update together; a current app is omitted", async () => {
    const f = await fixture();
    const store = new UpdateRunStore(f.gateway.runtime, f.gateway.userId);
    const remoteId = crypto.randomUUID();
    let phase = "idle";
    const desktops: string[] = [];

    const center = new UpdateCenter({
      read: () => store.read(),
      write: (run) => store.write(run),
      snapshot: async () => {
        const snapshot = await updatesSnapshot(f.gateway.core);
        // Remote app transport is exercised separately over pinned TLS in desktop-updates.test.ts.
        snapshot.workers.push(
          create(ui.WorkerUpdateSchema, {
            workerId: remoteId,
            name: "Remote app",
            installKind: "desktop",
            state: "managed_externally",
            desktop: {
              version: phase === "succeeded" ? "2.0.0" : "1.0.0",
              availableVersion: "2.0.0",
              connected: true,
              phase,
            },
          }),
          create(ui.WorkerUpdateSchema, {
            workerId: crypto.randomUUID(),
            name: "Current app",
            installKind: "desktop",
            state: "managed_externally",
            desktop: { version: "2.0.0", availableVersion: "2.0.0", connected: true },
          }),
        );

        return snapshot;
      },
      manage: (request) => f.gateway.core.updates.manage(request),
      desktop: async (request) => {
        desktops.push(request.workerId);
        phase = "downloading";
      },
      computer: async () => {
        throw new Error("No computer selected");
      },
    });

    await center.begin();
    expect((await center.status())?.steps.map((s) => s.kind)).toEqual(["worker", "desktop"]);
    const command = await workerCommand(f, center);
    expect(desktops).toEqual([remoteId]);
    expect((await center.status())?.steps.map((s) => s.state)).toEqual(["running", "running"]);
    await f.client.report(
      { workerId: f.gateway.workerId, commandId: command.id, state: "succeeded", version: "2.0.0" },
      { headers: f.headers },
    );
    await f.client.check({ ...f.hello, version: "2.0.0" }, { headers: f.headers });
    await center.tick();
    await center.tick();
    expect((await center.status())?.steps.map((s) => s.state)).toEqual(["succeeded", "running"]);
    expect(f.gateway.worker.commands.some((command) => command.case === "installCli")).toBe(false);
    phase = "succeeded";
    await center.tick();
    await center.tick();
    expect((await center.status())?.steps.map((s) => s.state)).toEqual(["succeeded", "succeeded"]);
    expect(f.gateway.worker.commands.some((command) => command.case === "installCli")).toBe(false);
    expect(desktops).toEqual([remoteId]);
    expect((await center.status())?.state).toBe("succeeded");
  });

  test("matching application versions cannot bypass the protocol compatibility gate", async () => {
    const f = await fixture();
    await f.gateway.api.manageUpdates({ action: "update_all" });
    await workerCommand(f);
    await f.client.check(
      { ...f.hello, version: "2.0.0", minWorkerLinkProtocol: 9, workerLinkProtocol: 9 },
      { headers: f.headers },
    );

    const step = await eventually(
      async () => {
        await f.gateway.core.updateCenter.tick();

        return (await f.gateway.api.getUpdates({})).run?.steps[0];
      },
      (step) => step?.state === "failed",
      5000,
    );

    expect(step?.reason).toContain("incompatible");
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);
  });

  test("an external gateway is skipped while a binary worker updates successfully", async () => {
    const f = await fixture("docker", "1.5.0");
    await externalCliReport(f.gateway);
    const snapshot = await f.gateway.api.getUpdates({});
    expect(externalUpdatesAvailable(snapshot)).toBe(true);
    expect(bulkUpdatesAvailable(snapshot)).toBe(true);
    const result = await f.gateway.api.manageUpdates({ action: "update_all" });
    expect(result.gatewayUpdateAvailable).toBe(true);
    expect(result.run?.steps.filter((step) => step.state !== "skipped").map((s) => [s.kind, s.version])).toEqual([
      ["worker", "1.5.0"],
    ]);
    expect(result.run?.steps.filter((step) => step.state === "skipped")).toHaveLength(1);
    const command = await workerCommand(f);
    expect(command.version).toBe("1.5.0");
    await f.client.report(
      { workerId: f.gateway.workerId, commandId: command.id, state: "succeeded", version: "1.5.0" },
      { headers: f.headers },
    );
    await f.client.check({ ...f.hello, version: "1.5.0" }, { headers: f.headers });
    await f.gateway.core.updateCenter.tick();
    await f.gateway.core.updateCenter.tick();
    expect((await f.gateway.api.getUpdates({})).run?.state).toBe("succeeded");
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);
    expect(f.restarted()).toBe(false);
  });

  test("external Canopy updates and an installable CLI leave the Canopy run empty", async () => {
    const f = await fixture("docker", "1.0.0");
    await f.client.check({ ...f.hello, installKind: "docker" }, { headers: f.headers });
    const snapshot = await f.gateway.api.getUpdates({});
    expect(snapshot.cliWorkers.find((worker) => worker.id === f.gateway.workerId)?.cliTools[0]?.updateAvailable).toBe(
      true,
    );
    expect(externalUpdatesAvailable(snapshot)).toBe(true);
    expect(bulkUpdatesAvailable(snapshot)).toBe(false);
    expect(await failure(f.gateway.api.manageUpdates({ action: "canopy_update_all" }))).toContain(
      "No updates Canopy can install",
    );
    expect((await f.gateway.api.getUpdates({})).run).toBeUndefined();
    expect(await new UpdateRunStore(f.gateway.runtime, f.gateway.userId).read()).toBeUndefined();
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);
    expect(f.restarted()).toBe(false);
  });

  test("a snapshot hides an obsolete external-gateway failure but preserves actual worker failures", async () => {
    const f = await fixture("docker", "1.0.0");
    await externalCliReport(f.gateway);
    await f.client.check({ ...f.hello, installKind: "docker" }, { headers: f.headers });
    const store = new UpdateRunStore(f.gateway.runtime, f.gateway.userId);

    const run = create(ui.UpdateRunSchema, {
      id: crypto.randomUUID(),
      state: "blocked",
      reason: "Gateway: Managed externally",
      steps: [
        {
          kind: "gateway",
          state: "blocked",
          reason: "[failed_precondition] Managed externally — Managed externally. Pull the new image tag.",
        },
      ],
    });

    await store.write(run);
    expect((await f.gateway.api.getUpdates({})).run).toBeUndefined();
    run.steps.push(create(ui.UpdateStepSchema, { kind: "worker", state: "failed", reason: "SHA-256 mismatch" }));
    await store.write(run);
    expect((await f.gateway.api.getUpdates({})).run?.id).toBe(run.id);
  });

  test("retrying an older bulk run leaves a newer standalone worker update in progress", async () => {
    const f = await fixture();
    await f.gateway.api.manageUpdates({ action: "worker", workerId: f.gateway.workerId });
    const command = await workerCommand(f);
    await f.client.report(
      { workerId: f.gateway.workerId, commandId: command.id, state: "waiting_idle", version: command.version },
      { headers: f.headers },
    );

    const run = create(ui.UpdateRunSchema, {
      id: crypto.randomUUID(),
      state: "failed",
      steps: [
        {
          kind: "gateway",
          label: "Gateway",
          version: "1.5.0",
          state: "failed",
          reason: "The selected gateway release changed; check for updates and retry",
        },
        {
          kind: "worker",
          workerId: f.gateway.workerId,
          version: "1.5.0",
          state: "blocked",
          reason: "Update Gateway successfully before retrying this item.",
        },
      ],
    });

    const store = new UpdateRunStore(f.gateway.runtime, f.gateway.userId);
    await store.write(run);

    const result = await f.gateway.api.manageUpdates({ action: "canopy_retry_failed", desktopRequestId: run.id });

    expect(result.run).toMatchObject({ id: run.id, state: "superseded", reason: "" });
    expect(result.run?.steps.map((step) => [step.state, step.version])).toEqual([
      ["succeeded", "1.5.0"],
      ["dismissed", "1.5.0"],
    ]);
    expect(await store.read()).toEqual(result.run!);
    expect(result.workers.find((worker) => worker.workerId === f.gateway.workerId)).toMatchObject({
      version: "1.0.0",
      targetVersion: "2.0.0",
      state: "waiting_idle",
    });
    const [stored] = await f.gateway.core.updates.options.persistence.workers();

    expect(stored?.command?.id).toBe(command.id);
    expect(f.downloads()).toBe(0);
    expect(f.restarted()).toBe(false);
  });

  test("a self-updatable gateway stages and restarts first; the chain waits for its new running version", async () => {
    const f = await fixture("binary", "1.0.0");
    const started = await f.gateway.api.manageUpdates({ action: "update_all" });
    expect(started.run?.steps[0]?.kind).toBe("gateway");
    expect(await eventually(async () => f.restarted(), Boolean)).toBe(true);
    expect(await readUpdateRecord(f.gateway.core.updates.options.binaryPath)).toMatchObject({
      state: "restarting",
      previousGatewayDatabase: "sqlite",
    });
    expect(await f.gateway.api.getUpdates({})).toMatchObject({
      gatewayState: "restarting",
      canCancelUpdateRun: false,
    });
    await expect(
      f.gateway.api.manageUpdates({ action: "canopy_cancel_update_run", desktopRequestId: started.run!.id }),
    ).rejects.toMatchObject({ code: Code.FailedPrecondition });
    await f.gateway.core.updateCenter.tick();
    const run = await new UpdateRunStore(f.gateway.runtime, f.gateway.userId).read();
    expect(run?.steps.map((s) => s.state)).toEqual(["running", "queued"]);
    expect(f.gateway.worker.commands.some((c) => c.case === "installCli")).toBe(false);
  });

  test("turns sent during the update announcement stay queued and resume if the announcement fails", async () => {
    const { gateway } = await fixture("binary", "1.0.0");
    const { api, worker } = gateway;
    const projectId = (await api.createProject({ name: "Update queue" })).project!.id;

    const workspaceId = (await api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/update" }))
      .workspace!.id;

    const thread = (
      await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, clientRequestId: crypto.randomUUID() })
    ).thread!;

    await eventually(
      () => api.getThread({ threadId: thread.id }),
      (r) => r.thread?.status === "idle",
    );
    const announce = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();

    const spy = spyOn(gateway.core.departures, "announce").mockImplementation(() => {
      reached.resolve();

      return announce.promise;
    });

    const updateFailed = failure(api.manageUpdates({ action: "gateway" }));

    try {
      await Promise.race([
        reached.promise,
        updateFailed.then((reason) => {
          throw new Error(`Gateway never announced the update: ${reason}`);
        }),
      ]);
      const { turn } = await api.sendMessage({ threadId: thread.id, text: "Run once updates allow it" });
      const turnId = turn!.id;
      expect(turn?.status).toBe("queued");
      expect(worker.commands.some((c) => c.case === "startTurn" && c.value.turnId === turnId)).toBe(false);
      announce.reject(new Error("Update announcement failed"));
      await updateFailed;
      await eventually(
        async () => worker.commands.some((c) => c.case === "startTurn" && c.value.turnId === turnId),
        Boolean,
      );
    } finally {
      announce.resolve();
      await updateFailed;
      spy.mockRestore();
    }
  });

  test("cancelling while the gateway waits frees queued updates and resumes deferred turns", async () => {
    let idle = false;
    const idleObserved = Promise.withResolvers<void>();

    const f = await fixture("binary", "1.0.0", async () => {
      if (idle) idleObserved.resolve();

      return idle;
    });

    const { api, core, worker, workerId } = f.gateway;
    const projectId = (await api.createProject({ name: "Update cancellation" })).project!.id;
    const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/update" })).workspace!.id;

    const thread = (
      await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, clientRequestId: crypto.randomUUID() })
    ).thread!;

    await eventually(
      () => api.getThread({ threadId: thread.id }),
      (r) => r.thread?.status === "idle",
    );
    const { run } = await api.manageUpdates({ action: "canopy_update_all" });

    const waiting = await eventually(
      () => api.getUpdates({}),
      (r) => r.canCancelUpdateRun,
    );

    expect(waiting).toMatchObject({ gatewayState: "waiting_idle", departure: { state: "updating" } });
    expect(waiting.run?.steps.map(({ state }) => state)).toEqual(["running", "queued"]);
    const { turn } = await api.sendMessage({ threadId: thread.id, text: "Resume after cancellation" });
    const turnStarted = () => worker.commands.some((c) => c.case === "startTurn" && c.value.turnId === turn!.id);
    expect(turn?.status).toBe("queued");
    expect(turnStarted()).toBe(false);

    const save = core.departures.cancelUpdate.bind(core.departures);
    const saving = Promise.withResolvers<void>();
    const allowSave = Promise.withResolvers<void>();

    const spy = spyOn(core.departures, "cancelUpdate").mockImplementation(async (version, persist) => {
      saving.resolve();
      await allowSave.promise;
      await save(version, persist);
    });

    const request = { action: "canopy_cancel_update_run", desktopRequestId: run!.id };
    const cancel = api.manageUpdates(request);

    try {
      await saving.promise;
      idle = true;
      await idleObserved.promise;
      expect((await api.getUpdates({})).gatewayState).toBe("waiting_idle");
      expect(turnStarted()).toBe(false);
    } finally {
      allowSave.resolve();

      try {
        await cancel;
      } finally {
        spy.mockRestore();
      }
    }

    const cancelled = await cancel;
    expect(cancelled).toMatchObject({
      gatewayState: "idle",
      canCancelUpdateRun: false,
      departure: { state: "cancelled" },
      run: { id: run!.id, state: "cancelled" },
    });
    expect(cancelled.run?.steps.map(({ state }) => state)).toEqual(["cancelled", "cancelled"]);
    expect(bulkUpdatesAvailable(cancelled)).toBe(true);
    expect(await eventually(async () => turnStarted(), Boolean)).toBe(true);
    await core.updateCenter.tick();
    expect(await api.manageUpdates(request)).toMatchObject({ run: { id: run!.id, state: "cancelled" } });
    expect(f.downloads()).toBe(0);
    expect(f.restarted()).toBe(false);

    const { gateway: reopened } = await f.replaceGateway();
    expect(await reopened.api.getUpdates({})).toMatchObject({
      gatewayState: "idle",
      departure: { state: "cancelled" },
      run: { id: run!.id, state: "cancelled" },
    });
    expect(await reopened.core.updateCenter.begin(true, true)).toBeUndefined();
  });

  test("automatic updates run Update all only after opt-in and once the owner's turns are quiet", async () => {
    const f = await fixture("binary", "1.0.0");
    const { api, core, runtime } = f.gateway;
    const auto = core.updateCenter.automatic!;
    const projectId = (await api.createProject({ name: "Auto update" })).project!.id;

    const workspaceId = (await api.createWorkspace({ projectId, workerId: f.gateway.workerId, rootPath: "/repo/auto" }))
      .workspace!.id;

    const thread = (
      await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, clientRequestId: crypto.randomUUID() })
    ).thread!;

    expect(await auto.tick()).toBe(false);
    const { user } = await api.getSettings({});
    await api.updateUserSettings({ appUpdates: { autoUpdate: true }, expectedVersion: user!.version });
    await api.sendMessage({ threadId: thread.id, text: "Recent work" });

    const sql = <A>(query: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) =>
      runtime.runPromise(Effect.flatMap(SqlClient.SqlClient, query));

    expect(
      await eventually(
        () => sql((q) => q<{ status: string }>`SELECT status FROM turns WHERE thread_id = ${thread.id}`),
        (rows) => rows[0]?.status === "completed",
      ),
    ).toMatchObject([{ status: "completed" }]);
    expect(await auto.tick()).toBe(false);

    const inactive = canonicalTime(new Date(Date.now() - 600_000));

    const turns = (status: string) =>
      sql(
        (q) => q`UPDATE turns SET status = ${status}, queued_at = ${inactive},
          started_at = ${inactive}, completed_at = ${inactive}
          WHERE thread_id = ${thread.id}`,
      );

    await turns("running");
    expect(await auto.tick()).toBe(false);
    await turns("completed");
    expect(await auto.tick()).toBe(true);
    const { run } = await api.getUpdates({});
    expect(run?.automatic).toBe(true);
    expect(run?.steps.map((step) => step.kind)).toEqual(["gateway", "worker"]);
    expect(await eventually(async () => f.restarted(), Boolean)).toBe(true);
  });

  test("a failed gateway blocks its workers while an independent app still updates", async () => {
    const f = await fixture("binary", "1.0.0");
    const store = new UpdateRunStore(f.gateway.runtime, f.gateway.userId);
    const commands: string[] = [];

    const center = new UpdateCenter({
      read: () => store.read(),
      write: (run) => store.write(run),
      snapshot: async () => {
        const snapshot = await updatesSnapshot(f.gateway.core);
        snapshot.workers.push(
          create(ui.WorkerUpdateSchema, {
            workerId: "independent-app",
            name: "Independent app",
            installKind: "desktop",
            desktop: {
              connected: true,
              version: commands.includes("desktop") ? "2.0.0" : "1.0.0",
              availableVersion: "2.0.0",
            },
          }),
        );

        return snapshot;
      },
      manage: async (request) => {
        commands.push(request.action);
        throw new Error("Gateway download failed. Check the connection and retry.");
      },
      desktop: async () => {
        commands.push("desktop");
      },
      computer: async () => {
        throw new Error("No linked app in this fixture");
      },
    });

    await center.begin();

    const run = await eventually(
      async () => {
        await center.tick();

        return center.status();
      },
      (run) => run?.state !== "running",
      5000,
    );

    expect(commands).toEqual(["gateway", "desktop"]);
    expect(run?.steps.map((step) => step.state)).toEqual(["failed", "blocked", "succeeded"]);
    expect(run?.steps[1]?.reason).toContain("Gateway");
  });

  test("retries reject indices from a mixed legacy run, then retry only its Canopy failure", async () => {
    const f = await fixture();
    const store = new UpdateRunStore(f.gateway.runtime, f.gateway.userId);

    const legacy = create(ui.UpdateRunSchema, {
      id: crypto.randomUUID(),
      state: "failed",
      steps: [
        { kind: "cli", state: "failed", workerId: f.gateway.workerId, provider: Provider.CLAUDE, version: "2.0.0" },
        { kind: "worker", state: "failed", workerId: f.gateway.workerId, version: "2.0.0", reason: "Download failed" },
      ],
    });

    await store.write(legacy);

    for (const action of ["retry_step", "retry_failed", "canopy_retry_step", "canopy_retry_failed"]) {
      expect(
        await failure(f.gateway.api.manageUpdates({ action, desktopRequestId: legacy.id, updateStepIndex: 0 })),
      ).toContain("current results");
    }

    const migrated = (await f.gateway.api.getUpdates({})).run!;
    expect(migrated.id).not.toBe(legacy.id);
    expect(migrated.steps.map((step) => [step.kind, step.state])).toEqual([["worker", "failed"]]);
    expect((await store.read())?.id).toBe(migrated.id);
    const retried = await f.gateway.api.manageUpdates({ action: "canopy_retry_failed", desktopRequestId: migrated.id });
    expect(retried.run?.steps.map((step) => [step.kind, step.state])).toEqual([["worker", "running"]]);
    const command = await workerCommand(f);
    await f.client.report(
      { workerId: f.gateway.workerId, commandId: command.id, state: "succeeded", version: "2.0.0" },
      { headers: f.headers },
    );
    await f.client.check({ ...f.hello, version: "2.0.0" }, { headers: f.headers });
    await f.gateway.core.updateCenter.tick();
    expect((await f.gateway.api.getUpdates({})).run?.state).toBe("succeeded");
    expect(f.gateway.worker.commands.some((command) => command.case === "installCli")).toBe(false);
  });

  test("plans and durable state are owner-scoped; a role change prevents binary updates", async () => {
    const f = await fixture();

    const foreign = await f.gateway.runtime.runPromise(
      GatewayStore.use((s) => s.ensureUser("foreign-update@example.test", "Other owner")),
    );

    const worker = await f.gateway.runtime.runPromise(
      GatewayStore.use((s) => s.addWorker({ name: "foreign", ownerUserId: foreign })),
    );

    await f.gateway.api.manageUpdates({ action: "update_all" });
    const run = (await f.gateway.api.getUpdates({})).run;
    expect(run?.steps.some((s) => s.workerId === worker.workerId)).toBe(false);
    expect(await new UpdateRunStore(f.gateway.runtime, foreign).read()).toBeUndefined();
    expect(await failure(f.gateway.api.installCli({ workerId: worker.workerId, provider: Provider.CLAUDE }))).toContain(
      "not found",
    );
    await f.gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE users SET role = 'user' WHERE id = ${f.gateway.userId}`;
      }),
    );
    expect(
      await failure(
        f.gateway.core.updates.manage(
          create(ui.ManageUpdatesRequestSchema, { action: "worker", workerId: f.gateway.workerId }),
        ),
      ),
    ).toContain("administrator");
  });
});
