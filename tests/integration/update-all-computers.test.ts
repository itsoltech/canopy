import { afterEach, describe, expect, test } from "bun:test";
import { create, toJsonString } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { CliInstallMethod, CliToolsReportSchema, Provider, ProviderProfileKind, ui, update } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import {
  REMOTE_APP_UPDATE,
  REMOTE_CLI_UPGRADE_ONLY,
  REMOTE_THREADS,
  CONFIG_SYNC,
  qualifyId,
} from "@canopy/domain/computers";
import {
  ACP_THREADS_CAPABILITY,
  ACP_CLI_UPDATES_CAPABILITY,
  CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { createGrpcClientTransport } from "@canopy/transport";
import { remoteServe, sharedHost, uiHandlers } from "@canopy/gateway/api";
import { LocalDesktopControl } from "../../apps/desktop/src/local-control.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { serveComputerUpdates, refreshComputerUpdates } from "../../apps/gateway/src/updates/linked.ts";
import { createUpdateCenter } from "../../apps/gateway/src/updates/center-composition.ts";
import { UpdateRunStore } from "../../apps/gateway/src/updates/run-store.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, failure, startTestGateway, type TestGateway } from "./support/gateway.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
}, 30_000);

async function gateway(storage?: NonNullable<Parameters<typeof startTestGateway>[0]>["storage"]) {
  const registry = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ latest: "2.0.0", version: "2.0.0" }),
  });

  cleanups.push(() => {
    registry.stop(true);
  });

  const gateway = await startTestGateway({
    ...(storage && { storage }),
    role: "desktop",
    worker: {
      hello: {
        capabilities: [
          "cli_install",
          ACP_THREADS_CAPABILITY,
          ACP_CLI_UPDATES_CAPABILITY,
          CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
          "desktop_bundled",
        ],
      },
    },
    updates: { kind: "desktop", version: "2.0.0", source: { fetch: async () => Response.json([]) } },
    cliLatest: {
      sources: {
        claude: `${registry.url}`,
        codex: `${registry.url}`,
        grok: `${registry.url}`,
        antigravity: `${registry.url}`,
      },
      allowHttpForTests: true,
    },
  });

  const close = gateway.close;
  let closed = false;
  gateway.close = async (keepDatabase = false) => {
    if (closed) return;
    closed = true;
    gateway.core.updateCenter.stop();
    gateway.core.updates.close();
    await close(keepDatabase);
  };

  cleanups.push(() => gateway.close());
  const updater = createClient(update.UpdateService, createGrpcClientTransport({ baseUrl: gateway.grpcUrl }));
  await updater.check(
    {
      workerId: gateway.workerId,
      version: "2.0.0",
      installKind: "desktop",
      os: "linux",
      arch: "x64",
      minWorkerLinkProtocol: 1,
      workerLinkProtocol: 1,
    },
    { headers: { authorization: `Bearer ${gateway.workerCredential}` } },
  );

  return gateway;
}

async function linkGateways(a: TestGateway, b: TestGateway, name = "Linked computer", peerSupportsGuard = true) {
  for (const gateway of [a, b]) {
    if (gateway.core.computers) continue;

    const computers = linkedComputers({
      store: new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey),
      host: "127.0.0.1",
      heartbeatMs: 1000,
      core: gateway.core,
      shared: sharedHost(gateway.core, uiHandlers(gateway.core)),
      serve: remoteServe(uiHandlers(gateway.core), gateway.core),
      updates: (nodeId, method, request) => serveComputerUpdates(gateway.core, nodeId, method, request),
      capabilities: [
        "presence",
        "unlink",
        REMOTE_THREADS,
        REMOTE_APP_UPDATE,
        CONFIG_SYNC,
        ...(gateway === a || peerSupportsGuard ? [REMOTE_CLI_UPGRADE_ONLY, ACP_CLI_UPDATES_CAPABILITY] : []),
      ],
    });

    gateway.core.computers = computers;
    gateway.core.network = computers.options.network;
    await computers.start();
    await computers.manage(
      create(ui.ComputerOperationRequestSchema, { action: "rename", name: gateway === a ? "This computer" : name }),
    );
    cleanups.push(() => computers.close());
  }

  const invitation = await a.api.createComputerPairing({ shareConfig: true });
  await b.api.linkComputer({ address: a.core.computers!.addresses[0]!, code: invitation.code, shareConfig: true });
  const nodeId = b.core.computers!.hello().nodeId;
  expect(await eventually(async () => a.core.computers!.reachable().includes(nodeId), Boolean, 15_000)).toBe(true);

  return nodeId;
}

/** Only records commands and reports scripted versions; it never invokes an installer. */
async function fakeApp(
  gateway: TestGateway,
  label: string,
  events: string[],
  available = true,
  previous?: ui.DesktopUpdateState,
) {
  let state =
    previous ??
    create(ui.DesktopUpdateStateSchema, {
      version: "1.0.0",
      channel: "nightly",
      phase: "idle",
      ready: available,
      updaterPhase: available ? "downloaded" : "idle",
      updaterVersion: available ? "2.0.0" : "",
    });

  const requests: string[] = [];

  const control = new LocalDesktopControl(gateway.api, gateway.workerId, (command) => {
    if (!command.requestId || requests.includes(command.requestId)) return;
    requests.push(command.requestId);
    events.push(label);
    state = create(ui.DesktopUpdateStateSchema, {
      ...state,
      requestId: command.requestId,
      targetVersion: "2.0.0",
      phase: "waiting_idle",
    });
    void control.report(toJsonString(ui.DesktopUpdateStateSchema, state));
  });

  await control.report(toJsonString(ui.DesktopUpdateStateSchema, state));
  const loop = control.run();
  cleanups.push(async () => {
    control.stop();
    await loop;
  });
  expect(await eventually(async () => gateway.core.appControl.snapshot().connected, Boolean)).toBe(true);

  return {
    requests,
    get snapshot() {
      return state;
    },
    stop: async () => {
      control.stop();
      await loop;
    },
    finish: async () => {
      state = create(ui.DesktopUpdateStateSchema, {
        ...state,
        version: "2.0.0",
        phase: "succeeded",
        ready: false,
        updaterPhase: "idle",
        updaterVersion: "",
        availableVersion: "2.0.0",
      });
      await control.report(toJsonString(ui.DesktopUpdateStateSchema, state));
      expect(await eventually(async () => gateway.core.appControl.snapshot().version === "2.0.0", Boolean)).toBe(true);
    },
  };
}

async function clis(gateway: TestGateway, versions: [string, string], state = "") {
  await gateway.core.cli.report(
    gateway.core.link.connections.get(gateway.workerId)!,
    create(CliToolsReportSchema, {
      os: "linux",
      arch: "x64",
      tools: [Provider.CLAUDE, Provider.CODEX].map((provider, index) => {
        const command = gateway.worker.commands.findLast(
          (command) => command.case === "installCli" && command.value.provider === provider,
        );

        return {
          provider,
          version: versions[index] || "",
          installable: true,
          method: index === 0 ? CliInstallMethod.NATIVE : CliInstallMethod.NPM,
          ...(state &&
            command?.case === "installCli" && {
              install: {
                installId: command.value.installId,
                state,
              },
            }),
        };
      }),
    }),
  );
  await gateway.core.cli.checks.tick(gateway.workerId, true);
}

async function tickUntil(gateway: TestGateway, predicate: (run: ui.UpdateRun | undefined) => boolean) {
  expect(
    await eventually(
      async () => {
        await gateway.core.updateCenter.tick();

        return predicate((await gateway.api.getUpdates({})).run);
      },
      Boolean,
      15_000,
    ),
  ).toBe(true);
}

describe.skipIf(!dockerAvailable)("Update all across linked computers with fake updaters", () => {
  test("guarded CLI installs cannot reach an older linked gateway", async () => {
    const a = await gateway();
    const b = await gateway();
    await clis(b, ["1.0.0", "2.0.0"]);
    const nodeId = await linkGateways(a, b, "Older computer", false);
    const request = { workerId: qualifyId(b.workerId, nodeId), provider: Provider.CLAUDE, version: "2.0.0" };
    expect(
      (await b.api.getOverview({})).workers.find((w) => w.id === b.workerId)?.cliTools[0]?.upgradeOnlySupported,
    ).toBe(true);

    const remoteTool = await eventually(async () => {
      refreshComputerUpdates(a.core, nodeId);

      return (await a.api.getUpdates({})).computers
        .find((c) => c.nodeId === nodeId)
        ?.updates?.cliWorkers.find((w) => w.id === request.workerId)?.cliTools[0];
    }, Boolean);

    expect(remoteTool?.upgradeOnlySupported).toBe(false);
    expect(await failure(a.api.installCli({ ...request, upgradeOnly: true }))).toContain(
      "Update Canopy on this computer",
    );
    expect(b.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(0);

    const acp = { ...request, provider: Provider.ACP, toolId: "reviewer", expectedSource: "worker-source" };
    expect(await failure(a.api.installCli(acp))).toContain("Update both computers");
    expect(await failure(a.api.installCli({ ...request, provider: Provider.ANTIGRAVITY }))).toContain(
      "Update both computers",
    );
    expect(b.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(0);

    expect((await a.api.installCli(request)).started).toEqual([b.workerId]);
    expect(b.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(1);
  });

  test("the authenticated linked CLI route preserves a supplied UUID in commands and reports", async () => {
    const a = await gateway();
    const b = await gateway();
    await clis(b, ["1.0.0", "2.0.0"]);
    const nodeId = await linkGateways(a, b);
    const workerId = qualifyId(b.workerId, nodeId);
    const installId = crypto.randomUUID();

    expect(
      await failure(
        a.api.installCli({
          workerId,
          provider: Provider.CLAUDE,
          version: "2.0.0",
          installId: qualifyId(installId, nodeId),
        }),
      ),
    ).toContain("install_id must be a UUID");
    expect(b.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(0);

    b.worker.handlers.set("installCli", async (value, reply) => {
      if (value.$typeName !== "canopy.worker.v1.InstallCli") throw new Error("Expected CLI command");
      await clis(b, ["1.0.0", "2.0.0"], "running");
      reply(true);
    });

    const response = await a.api.installCli({
      workerId,
      provider: Provider.CLAUDE,
      version: "2.0.0",
      installId,
      upgradeOnly: true,
    });

    expect(response.started).toEqual([b.workerId]);
    expect(b.worker.commands.filter((command) => command.case === "installCli")).toMatchObject([
      { case: "installCli", value: { provider: Provider.CLAUDE, version: "2.0.0", installId, upgradeOnly: true } },
    ]);

    const report = async () => {
      refreshComputerUpdates(a.core, nodeId);
      const computer = (await a.api.getUpdates({})).computers.find((computer) => computer.nodeId === nodeId);

      return computer?.updates?.cliWorkers.find((worker) => worker.id === workerId);
    };

    const running = await eventually(report, (worker) => worker?.cliTools[0]?.tool?.install?.state === "running");
    expect(running?.nodeId).toBe(nodeId);
    expect(running?.cliTools[0]?.upgradeOnlySupported).toBe(true);
    expect(running?.cliTools[0]?.tool?.install?.installId).toBe(installId);
    await clis(b, ["2.0.0", "2.0.0"], "succeeded");
    const finished = await eventually(report, (worker) => worker?.cliTools[0]?.tool?.install?.state === "succeeded");
    expect(finished?.cliTools[0]?.tool).toMatchObject({
      version: "2.0.0",
      install: { installId, state: "succeeded" },
    });
    expect(a.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(0);
  }, 60_000);

  test("linked ACP installs preserve the selected worker profile and source while private reports stay at home", async () => {
    const a = await gateway();
    const b = await gateway();
    const nodeId = await linkGateways(a, b);
    const workerId = qualifyId(b.workerId, nodeId);
    const id = crypto.randomUUID();
    const path = "/private/agent-distributions/receipt/bin/bridge";

    const selected = {
      toolId: id,
      provider: Provider.ACP,
      agentId: "pi",
      label: "Writer",
      version: "0.1.0+pi.1.0.0",
      latestVersion: "0.1.0+pi.2.0.0",
      updateSource: "a".repeat(64),
      installResource: `prefix:${path}`,
      method: CliInstallMethod.ACP_REGISTRY,
      installable: true,
      path,
      resolvedPath: `${path}/active`,
      manualCommand: `${path} update`,
      versionError: path,
      detail: path,
      alternatives: [{ path }],
    };

    const other = {
      ...selected,
      toolId: "second",
      latestError: path,
      agentId: "opencode",
      label: "Another profile",
      version: "1.0.0",
      latestVersion: "2.0.0",
      updateSource: "b".repeat(64),
    };

    const createProfile = async (profileId: string, command: string, args: string[]) =>
      b.api.saveProviderInstance({
        create: true,
        harness: Provider.ACP,
        id: profileId,
        label: "Misleading product name",
        kind: ProviderProfileKind.NATIVE,
        runtime: { binaryPath: command, launchArgs: args },
        workerIds: [b.workerId],
      });

    await createProfile(id, path, []);
    await createProfile("second", "opencode", ["acp"]);
    const host = async () => (await b.api.getOverview({})).workers.find((w) => w.id === b.workerId)!;

    const config = await eventually(
      host,
      (w) => w.configVersion === w.appliedVersion && w.providerInstances.some((i) => i.id === "second" && i.enabled),
    );

    expect(config.providerInstances.find((i) => i.id === id)?.agentId).toBe("");
    expect(config.providerInstances.find((i) => i.id === "second")?.agentId).toBe("opencode");
    const installId = crypto.randomUUID();

    const tools = [
      other,
      { ...selected, install: { installId, state: "failed", error: path } },
      { ...selected, toolId: "unassigned" },
    ];

    b.worker.link.send({ case: "cliTools", value: { configVersion: config.configVersion, tools } });
    b.worker.link.send({
      case: "cliInstallProgress",
      value: { provider: Provider.ACP, toolId: id, installId, lines: [path] },
    });
    b.worker.link.send({
      case: "cliInstallProgress",
      value: { provider: Provider.ACP, toolId: "second", installId, lines: ["unrelated log"] },
    });

    const atHome = await eventually(
      host,
      (w) => w.cliTools.find((item) => item.tool?.toolId === id)?.log.includes(path) === true,
    );

    expect(atHome.cliTools.map((i) => i.tool?.toolId)).toEqual(["second", id]);
    expect(atHome.cliTools[1]?.log).toEqual([path]);
    expect(atHome.providerInstances.find((i) => i.id === id)?.agentId).toBe("pi");
    expect((await b.api.listProviderInstances({})).instances.find((i) => i.id === id)?.agentId).toBe("pi");

    const remote = async () => {
      refreshComputerUpdates(a.core, nodeId);

      return (await a.api.getUpdates({})).computers
        .find((c) => c.nodeId === nodeId)
        ?.updates?.cliWorkers.find((w) => w.id === workerId);
    };

    const view = await eventually(
      remote,
      (w) => w?.cliTools.some((i) => i.tool?.toolId === id && i.action === "update") === true,
    );

    expect(view?.cliTools.find((i) => i.tool?.toolId === id)).toMatchObject({
      tool: { agentId: "pi", path: "", updateSource: selected.updateSource },
      log: [],
      latest: { toolId: id, version: selected.latestVersion },
      blockedReason: "",
      upgradeOnlySupported: true,
    });
    expect(view && toJsonString(ui.WorkerSchema, view)).not.toContain(path);

    const checked = await a.api.checkCliUpdates({ workerId });
    expect(checked.latest.find((t) => t.toolId === "second")?.error).toBe("The worker could not check this release.");
    expect(toJsonString(ui.CheckCliUpdatesResponseSchema, checked)).not.toContain(path);

    const rpc = {
      workerId,
      provider: Provider.ACP,
      toolId: id,
      expectedSource: selected.updateSource,
      installId,
      upgradeOnly: true,
      version: selected.latestVersion,
    };

    expect(await failure(a.api.installCli({ ...rpc, expectedSource: other.updateSource }))).toContain("source changed");
    expect(await failure(a.api.installCli({ ...rpc, allWorkers: true }))).toContain("each ACP CLI");
    expect((await a.api.installCli(rpc)).started).toEqual([b.workerId]);
    expect(b.worker.commands.filter((c) => c.case === "installCli")).toMatchObject([
      {
        value: {
          toolId: id,
          expectedSource: selected.updateSource,
          provider: Provider.ACP,
          version: selected.latestVersion,
          installId,
        },
      },
    ]);

    const audit = await b.core.computers!.store.query<{ details: Record<string, string> }>(
      "SELECT details FROM audit_log WHERE action='worker.cli.install' AND target_id=$1::uuid",
      [b.workerId],
    );

    expect(audit.map((e) => e.details)).toMatchObject([{ provider: "acp", agentId: "pi", toolId: id, installId }]);
    expect(JSON.stringify(audit)).not.toContain(path);
    const checks = await b.api.checkCliUpdates({ workerId: b.workerId });
    expect(checks.latest.filter((x) => x.provider === Provider.ACP).map((x) => [x.toolId, x.version])).toEqual([
      ["second", "2.0.0"],
      [id, selected.latestVersion],
    ]);
    expect(b.worker.commands.findLast((c) => c.case === "probeProviders")).toMatchObject({
      value: { checkCliUpdates: true },
    });
    await a.api.manageComputer({ action: "share_config", nodeId, enabled: false });
    const after = await eventually(remote, (w) => w?.cliTools.find((i) => i.tool?.toolId === id)?.action === "");
    expect(after?.cliTools.find((i) => i.tool?.toolId === id)?.tool?.updateSource).toBe("");
    expect(after?.cliTools.find((i) => i.tool?.toolId === id)?.upgradeOnlySupported).toBe(false);
    expect(await failure(a.api.installCli(rpc))).toContain("Share configuration");
    // Retaining the profile id and absolute path cannot reuse a receipt for an old configuration revision.
    await b.api.setInstanceWorker({
      harness: Provider.ACP,
      id,
      workerId: b.workerId,
      overrides: { launchArgsSet: true, launchArgs: ["new-store"] },
    });
    const changed = await eventually(host, (w) => w.configVersion > config.configVersion);
    expect(changed.cliTools.find((i) => i.tool?.toolId === id)).toBeUndefined();
    expect(changed.providerInstances.find((i) => i.id === id)?.agentId).toBe("");
    expect(await failure(b.api.installCli({ ...rpc, workerId: b.workerId }))).toContain("check for updates");
    expect(b.worker.commands.filter((c) => c.case === "installCli")).toHaveLength(1);
  }, 60_000);

  test("linked apps overlap, the local app resumes after a restart, and no CLI installer is called", async () => {
    const a = await gateway();
    const b = await gateway();
    const c = await gateway();
    const events: string[] = [];
    const own = await fakeApp(a, "own app", events);
    const linked = await fakeApp(b, "linked app", events);
    const second = await fakeApp(c, "second linked app", events);
    await clis(a, ["1.0.0", "2.0.0"]);
    await clis(b, ["1.0.0", "1.0.0"]);
    const nodeId = await linkGateways(a, b);
    const secondNode = await linkGateways(a, c, "Second computer");
    expect(
      await eventually(async () => {
        const { computers } = await a.api.getUpdates({});
        const first = computers.find((computer) => computer.nodeId === nodeId)?.updates;
        const second = computers.find((computer) => computer.nodeId === secondNode)?.updates;

        return (
          first?.app?.ready && second?.app?.ready && first.cliWorkers.some((worker) => worker.cliTools.length === 2)
        );
      }, Boolean),
    ).toBe(true);

    expect(await failure(a.api.manageUpdates({ action: "canopy_update_all" }))).toContain(
      "Confirm the computer restart",
    );
    const started = await a.api.manageUpdates({ action: "canopy_update_all", confirmRestart: true });
    expect(started.run?.steps.map((step) => step.kind)).toEqual(["computer", "computer", "app"]);
    const duplicate = await a.api.manageUpdates({ action: "update_all" });
    expect(duplicate.run?.id).toBe(started.run?.id);
    await tickUntil(a, () => linked.requests.length === 1 && second.requests.length === 1);
    expect(own.requests).toEqual([]);
    await linked.finish();
    refreshComputerUpdates(a.core, nodeId);
    await tickUntil(
      a,
      (run) => run?.steps.find((step) => step.nodeId === nodeId && step.kind === "computer")?.state === "succeeded",
    );
    expect(own.requests).toEqual([]);
    await second.finish();
    refreshComputerUpdates(a.core, secondNode);
    await tickUntil(a, () => own.requests.length === 1);
    a.core.updateCenter.stop();
    const resumed = createUpdateCenter(a.core);
    expect((await resumed.status())?.id).toBe(started.run?.id);
    await resumed.tick();
    expect(own.requests).toHaveLength(1);
    await own.finish();
    expect(
      await eventually(
        async () => {
          await resumed.tick();

          return (await resumed.status())?.state;
        },
        (state) => state === "succeeded",
        15_000,
      ),
    ).toBe("succeeded");
    expect(events.slice(0, 2).sort()).toEqual(["linked app", "second linked app"]);
    expect(events[2]).toBe("own app");

    for (const target of [a, b, c])
      expect(target.worker.commands.some((command) => command.case === "installCli")).toBe(false);
    expect(
      (await new UpdateRunStore(a.runtime, a.userId).read())?.steps.every((step) => step.state === "succeeded"),
    ).toBe(true);
  }, 90_000);

  test("both generations of Update all decline CLI-only updates; an explicit CLI update still works", async () => {
    const a = await gateway();
    await clis(a, ["1.0.0", "2.0.0"]);
    const { cliWorkers } = await a.api.getUpdates({});
    expect(cliWorkers.find((worker) => worker.id === a.workerId)?.cliTools[0]?.updateAvailable).toBe(true);

    for (const action of ["update_all", "canopy_update_all"])
      expect(await failure(a.api.manageUpdates({ action }))).toContain("No updates Canopy can install");

    expect(await new UpdateRunStore(a.runtime, a.userId).read()).toBeUndefined();
    expect(a.worker.commands.some((command) => command.case === "installCli")).toBe(false);
    expect(
      (await a.api.installCli({ workerId: a.workerId, provider: Provider.CLAUDE, version: "2.0.0" })).started,
    ).toEqual([a.workerId]);
    expect(a.worker.commands.filter((command) => command.case === "installCli")).toHaveLength(1);
  });

  test("the own-app step survives a full gateway restart and the app's persisted outcome", async () => {
    const a = await gateway();
    const app = await fakeApp(a, "own app", []);
    const started = await a.api.manageUpdates({ action: "update_all", confirmRestart: true });
    await tickUntil(a, () => app.requests.length === 1);
    const storage = { pg: a.pg, secretsKey: a.secretsKey, workerId: a.workerId, workerCredential: a.workerCredential };
    await app.stop();
    await a.close(true);
    const restarted = await gateway(storage);

    const returned = await fakeApp(
      restarted,
      "own app",
      [],
      false,
      create(ui.DesktopUpdateStateSchema, {
        ...app.snapshot,
        version: "2.0.0",
        phase: "succeeded",
        ready: false,
        updaterPhase: "idle",
        updaterVersion: "",
        availableVersion: "2.0.0",
      }),
    );

    expect((await restarted.api.getUpdates({})).run?.id).toBe(started.run?.id);
    await tickUntil(restarted, (run) => run?.state === "succeeded");
    expect(returned.requests).toEqual([]);
    expect((await restarted.api.getUpdates({})).run?.steps.at(-1)?.kind).toBe("app");
  }, 60_000);
});
