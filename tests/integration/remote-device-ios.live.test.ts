import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { AgentTool, PermissionMode } from "@canopy/contracts";
import { objectsOf, parseObject, str, type JsonObject } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import sharp from "sharp";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";
import {
  buildSimulatorApp,
  bundleId,
  createIosSimulator,
  diagnoseIosDiscovery,
  iosSimulatorEnvironment,
  type IosSimulatorEnvironment,
} from "./support/ios-simulator.ts";
import { nativePostgres } from "./support/native-postgres.ts";
import { deviceTurn } from "./support/remote-device-turn.ts";
import { deviceInfo, deviceWorker } from "./support/remote-device-worker.ts";

const temp = tempDirs();
const version = "0.21.37";
const tool = AgentTool.DEVICE;
const exec = promisify(execFile);

async function timed<T>(name: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();

  try {
    return await run();
  } finally {
    console.info(`[iOS] ${name} ${((performance.now() - started) / 1000).toFixed(1)}s`);
  }
}

async function startNativeHost(gw: TestGateway, env: IosSimulatorEnvironment, cleanup: AsyncDisposableStack) {
  const executable = join(env.HOME, "agent-tools", "agent-device", version, "bin", "agent-device");
  cleanup.defer(async () => {
    if (existsSync(executable))
      await exec(executable, ["daemon", "stop", "--clean", "--state-dir", env.AGENT_DEVICE_STATE_DIR], {
        env,
        timeout: 30_000,
      });
  });
  const host = await deviceWorker(gw, env.HOME, "iOS host", { cliEnv: env });
  cleanup.defer(host.close);
  await installDevice(gw, host.workerId, executable);

  return { host, executable };
}

async function installDevice(gw: TestGateway, workerId: string, executable: string) {
  await gw.api.installAgentTool({ workerId, tool, version });

  const report = await eventually(
    async () => {
      await Bun.sleep(500);

      return deviceInfo(gw, workerId);
    },
    (r) =>
      (r?.install?.state === "failed" && !existsSync(executable)) ||
      (Boolean(r?.installed && r.path) &&
        r?.version === version &&
        ["succeeded", "failed"].includes(r.install?.state ?? "")),
    180_000,
  );

  // The pinned MCP works before a simulator is running. The manual tool's doctor can time out on a cold Xcode host.
  if (!report?.installed || report.version !== version || !report.path)
    throw new Error(
      `No pinned Device executable after install: ${report?.install?.error || report?.detail || "no report"}`,
    );
  expect(["succeeded", "failed"]).toContain(report.install?.state ?? "");
  expect(realpathSync(report.path)).toBe(realpathSync(executable));
}

// On a macOS arm64 host with Xcode, an iOS runtime, Node/npm and native PostgreSQL on PATH.
test.skipIf(process.env["CANOPY_LIVE_REMOTE_IOS"] !== "1")(
  "a thread on a worker without Device installs and opens its own app on a remote iPhone simulator and receives its screen",
  async () => {
    if (process.platform !== "darwin" || process.arch !== "arm64")
      throw new Error("The iOS Simulator check requires macOS arm64.");
    await using cleanup = new AsyncDisposableStack();
    const root = realpathSync(temp("canopy-ios-"));
    const pg = await timed("Initialize PostgreSQL", () => nativePostgres(root));
    cleanup.defer(pg.stop);
    const gw = await timed("Migrate and start gateway", () => startTestGateway({ postgres: pg }));
    cleanup.defer(() => gw.close(true));
    const source = await deviceWorker(gw, join(root, "a"), "Source");
    cleanup.defer(source.close);

    const projectId = (await gw.api.createProject({ name: "iOS test" })).project!.id;
    const rootPath = join(source.dir, "project");
    const env = iosSimulatorEnvironment(join(root, "b"));
    await timed("Compile simulator app", () => buildSimulatorApp(rootPath, env));
    const { workspace } = await gw.api.createWorkspace({ projectId, workerId: source.workerId, rootPath });
    const sim = await createIosSimulator(env, cleanup);

    const { host, executable } = await timed("Start Device host and install pinned CLI", () =>
      startNativeHost(gw, env, cleanup),
    );

    await gw.api.setAgentToolEnabled({ workerId: host.workerId, tool, enabled: true });
    await gw.api.setAgentToolEnabled({ workerId: host.workerId, tool, deviceSharing: { projectIds: [projectId] } });
    const turn = await deviceTurn(gw, { projectId, workspaceId: workspace!.id }, PermissionMode.FULL_ACCESS);
    cleanup.defer(turn.stop);
    await timed("Boot private simulator", sim.boot);

    const call = async (name: string, args: JsonObject = {}, timeoutMs = 120_000) => {
      const reply = await turn.call(name, args, AbortSignal.timeout(timeoutMs));
      const text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

      if (reply.isError) throw new Error(`${name}: ${text}`);

      return text;
    };

    const inventoryCallMs = 150_000;

    const devices = async () =>
      objectsOf(parseObject(await call("devices", { platform: "ios" }, inventoryCallMs))["devices"]);

    const expectedId = `${host.workerId}:${sim.id}`.toLowerCase();

    const available = () =>
      eventually(
        async () => {
          await Bun.sleep(1_000);

          return (await devices()).find((d) => str(d["id"]).toLowerCase() === expectedId);
        },
        (d) => d?.["booted"] === true && d["busy"] === false,
        180_000,
      );

    const device = await timed("Discover available simulator from the thread", available).catch(() => null);

    if (device?.["booted"] !== true || device["busy"] !== false) {
      const thread = device === null ? "call-failed" : device ? "unavailable" : "missing";
      const details = await diagnoseIosDiscovery(env, executable, version, sim.id);
      throw new Error(`Simulator discovery failed (thread=${thread}, ${details}).`);
    }

    const id = str(device["id"]);
    expect(device).toMatchObject({ worker: "iOS host", local: false, kind: "simulator", booted: true, busy: false });
    await call("acquire_device", { device: id, boot: false, timeoutMs: inventoryCallMs }, inventoryCallMs + 10_000);
    const receivedBeforeInstall = host.host.receivedBytes;
    await timed("Transfer and install app", () => call("install", { appPath: "Probe.app" }));
    expect(host.host.receivedBytes - receivedBeforeInstall).toBe(
      statSync(join(rootPath, "Probe.app", "Probe")).size + statSync(join(rootPath, "Probe.app", "Info.plist")).size,
    );
    expect(await sim.installedBundleId()).toBe(bundleId);
    await timed("Open app", () => call("open", { app: bundleId }));

    // SpringBoard can still be animating. Wait for this app's color in a real, decodable capture on A.
    const color = await timed("Receive app screenshot", () =>
      eventually(
        async () => {
          const path = realpathSync(str(parseObject(await call("screenshot"))["path"]));
          expect(path.startsWith(realpathSync(join(source.host.attachmentsRoot, turn.threadId)) + sep)).toBe(true);
          const frame = sharp(path);
          expect((await frame.metadata()).format).toBe("png");

          return (await frame.stats()).dominant;
        },
        (c) => c.r > 200 && c.g < 50 && c.b > 200,
        30_000,
      ),
    );

    expect(color.r).toBeGreaterThan(200);
    expect(color.g).toBeLessThan(50);
    expect(color.b).toBeGreaterThan(200);
    await timed("Release simulator and observe availability", async () => {
      expect(parseObject(await call("release_device"))["released"]).toBe(true);
      expect(await available()).toMatchObject({ id, busy: false, booted: true });
    });
  },
  13 * 60_000,
);
