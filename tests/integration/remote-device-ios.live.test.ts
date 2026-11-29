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
import { buildSimulatorApp, bundleId, iosSimulator } from "./support/ios-simulator.ts";
import { nativePostgres } from "./support/native-postgres.ts";
import { deviceTurn } from "./support/remote-device-turn.ts";
import { deviceInfo, deviceWorker } from "./support/remote-device-worker.ts";

const temp = tempDirs();
const version = "0.21.37";
const tool = AgentTool.DEVICE;

async function installNativeHost(
  gw: TestGateway,
  dir: string,
  simulator: { set: string; id: string },
  cleanup: AsyncDisposableStack,
) {
  const env = {
    HOME: dir,
    PATH: process.env["PATH"],
    TMPDIR: process.env["TMPDIR"],
    DEVELOPER_DIR: process.env["DEVELOPER_DIR"],
    AGENT_DEVICE_STATE_DIR: join(dir, "state"),
    AGENT_DEVICE_DAEMON_TRANSPORT: "socket",
    AGENT_DEVICE_IOS_SIMULATOR_DEVICE_SET: simulator.set,
    AGENT_DEVICE_IOS_RUNNER_LEASE_DIR: join(dir, "runner-leases"),
  };

  const executable = join(dir, "agent-tools", "agent-device", version, "bin", "agent-device");
  cleanup.defer(async () => {
    if (existsSync(executable))
      await promisify(execFile)(executable, ["daemon", "stop", "--clean", "--state-dir", env.AGENT_DEVICE_STATE_DIR], {
        env,
        timeout: 30_000,
      });
  });
  const host = await deviceWorker(gw, dir, "iOS host", { cliEnv: env });
  cleanup.defer(host.close);
  const { workerId } = host;
  await gw.api.installAgentTool({ workerId, tool, version });

  const report = await eventually(
    async () => {
      await Bun.sleep(500);

      return deviceInfo(gw, workerId);
    },
    (r) =>
      r?.install?.state === "failed" ||
      (r?.install?.state === "succeeded" &&
        Boolean(r.deviceInventory?.devices.some((d) => d.id.toLowerCase() === simulator.id.toLowerCase() && d.booted))),
    180_000,
  );

  if (report?.install?.state === "failed") throw new Error(`Agent Device install failed: ${report.install.error}`);
  expect(report?.install?.state).toBe("succeeded");
  expect(report?.version).toBe(version);
  expect(realpathSync(report!.path)).toBe(realpathSync(executable));

  return host;
}

// On a macOS arm64 host with Xcode, an iOS runtime, Node/npm and native PostgreSQL on PATH.
test.skipIf(process.env["CANOPY_LIVE_REMOTE_IOS"] !== "1")(
  "a thread on a worker without Device installs and opens its own app on a remote iPhone simulator and receives its screen",
  async () => {
    if (process.platform !== "darwin" || process.arch !== "arm64")
      throw new Error("The iOS Simulator check requires macOS arm64.");
    await using cleanup = new AsyncDisposableStack();
    const root = realpathSync(temp("canopy-ios-"));
    const sim = await iosSimulator(root, cleanup);
    const pg = await nativePostgres(root);
    cleanup.defer(pg.stop);
    const gw = await startTestGateway({ postgres: pg });
    cleanup.defer(() => gw.close(true));
    const source = await deviceWorker(gw, join(root, "a"), "Source");
    cleanup.defer(source.close);
    const host = await installNativeHost(gw, join(root, "b"), sim, cleanup);

    const projectId = (await gw.api.createProject({ name: "iOS test" })).project!.id;
    const rootPath = join(source.dir, "project");
    await buildSimulatorApp(rootPath);
    const { workspace } = await gw.api.createWorkspace({ projectId, workerId: source.workerId, rootPath });
    await gw.api.setAgentToolEnabled({ workerId: host.workerId, tool, enabled: true });
    await gw.api.setAgentToolEnabled({ workerId: host.workerId, tool, deviceSharing: { projectIds: [projectId] } });
    const turn = await deviceTurn(gw, { projectId, workspaceId: workspace!.id }, PermissionMode.FULL_ACCESS);
    cleanup.defer(turn.stop);

    const call = async (name: string, args: JsonObject = {}) => {
      const reply = await turn.call(name, args, AbortSignal.timeout(120_000));
      const text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

      if (reply.isError) throw new Error(`${name}: ${text}`);

      return text;
    };

    const devices = async () => objectsOf(parseObject(await call("devices", { platform: "ios" }))["devices"]);
    const expectedId = `${host.workerId}:${sim.id}`.toLowerCase();
    const device = (await devices()).find((d) => str(d["id"]).toLowerCase() === expectedId);
    const id = str(device?.["id"]);
    expect(device).toMatchObject({ worker: "iOS host", local: false, kind: "simulator", booted: true, busy: false });
    await call("acquire_device", { device: id, boot: false });
    const receivedBeforeInstall = host.host.receivedBytes;
    await call("install", { appPath: "Probe.app" });
    expect(host.host.receivedBytes - receivedBeforeInstall).toBe(
      statSync(join(rootPath, "Probe.app", "Probe")).size + statSync(join(rootPath, "Probe.app", "Info.plist")).size,
    );
    expect(await sim.installedBundleId()).toBe(bundleId);
    await call("open", { app: bundleId });

    // SpringBoard can still be animating. Wait for this app's color in a real, decodable capture on A.
    const color = await eventually(
      async () => {
        const path = realpathSync(str(parseObject(await call("screenshot"))["path"]));
        expect(path.startsWith(realpathSync(join(source.host.attachmentsRoot, turn.threadId)) + sep)).toBe(true);
        const frame = sharp(path);
        expect((await frame.metadata()).format).toBe("png");

        return (await frame.stats()).dominant;
      },
      (c) => c.r > 200 && c.g < 50 && c.b > 200,
      30_000,
    );

    expect(color.r).toBeGreaterThan(200);
    expect(color.g).toBeLessThan(50);
    expect(color.b).toBeGreaterThan(200);
    expect(parseObject(await call("release_device"))["released"]).toBe(true);
    expect(await devices()).toContainEqual(expect.objectContaining({ id, busy: false, booted: true }));
  },
  11 * 60_000,
);
