import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolResultSchema,
  PermissionMode,
  Provider,
  type AgentPreviewEvent,
  type AgentPreviewTarget,
} from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { watchPreviewActivity } from "@canopy/client-state/thread-preview-activity";
import { sharingChoices } from "@canopy/domain/agent-tool-settings";
import { objectOf, objectsOf, parseObject, str } from "@canopy/domain/json";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { Code, ConnectError } from "@connectrpc/connect";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { saveToolEnabled } from "../../apps/gateway/src/store/device-sharing.ts";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";
import {
  devicePreview,
  expectBorrowedFrame,
  expectLegacyDeviceStartRefused,
  expectRotatedDeviceTargetRefused,
} from "./support/remote-device-preview.ts";
import { deviceTurn, type DeviceProject } from "./support/remote-device-turn.ts";
import {
  android,
  deviceWorker,
  frame,
  phone,
  privatePhone,
  routeRequest,
  simulator,
  wirelessPhone,
  type DeviceWorker,
} from "./support/remote-device-worker.ts";

const temp = tempDirs();

const text = (result: CallToolResult) =>
  result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

function success(result: CallToolResult) {
  if (result.isError) throw new Error(text(result));

  return result;
}

const selected = (worker: DeviceWorker) => `${worker.workerId}:${simulator.id}`;

describe.skipIf(!dockerAvailable)("Agent Device across authenticated worker links", () => {
  let gw: TestGateway;
  let source: DeviceWorker;
  let mac: DeviceWorker;
  let secondMac: DeviceWorker;
  let shared: DeviceProject;
  let other: DeviceProject;
  let repo: string;
  const turns: Awaited<ReturnType<typeof deviceTurn>>[] = [];
  const labDevices = [simulator, phone, privatePhone, wirelessPhone];

  function buildApp(name: string, binary: Buffer) {
    const dir = join(repo, name);

    const plist =
      '<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Demo</string><key>CFBundleIdentifier</key><string>dev.example.demo</string></dict></plist>';

    mkdirSync(dir);
    writeFileSync(join(dir, "Info.plist"), plist);
    writeFileSync(join(dir, "Demo"), binary, { mode: 0o755 });

    return binary.byteLength + Buffer.byteLength(plist);
  }

  async function project(name: string) {
    const projectId = (await gw.api.createProject({ name })).project!.id;
    const rootPath = join(source.dir, name);
    mkdirSync(rootPath);
    const workspace = (await gw.api.createWorkspace({ projectId, workerId: source.workerId, rootPath })).workspace!;

    return { projectId, workspaceId: workspace.id, rootPath };
  }

  const share = (worker: DeviceWorker, projectIds: string[], allProjects?: boolean) =>
    gw.api.setAgentToolEnabled({
      workerId: worker.workerId,
      tool: AgentTool.DEVICE,
      deviceSharing: {
        projectIds,
        physicalDeviceIds: worker === mac ? [phone.id] : [],
        ...(allProjects !== undefined && { allProjects }),
      },
    });

  async function turn(project = shared, permission = PermissionMode.FULL_ACCESS) {
    const current = await deviceTurn(gw, project, permission);
    turns.push(current);

    return current;
  }

  beforeAll(async () => {
    gw = await startTestGateway();
    source = await deviceWorker(gw, temp("canopy-device-source-"), "Source");
    mac = await deviceWorker(gw, temp("canopy-device-host-"), "Lab Mac", labDevices, true);
    secondMac = await deviceWorker(gw, temp("canopy-device-spare-"), "Second Mac", [simulator, android]);
    const mobile = await project("Mobile");
    repo = mobile.rootPath;
    shared = mobile;
    other = await project("Other");

    for (const worker of [mac, secondMac]) {
      await gw.api.setAgentToolEnabled({ workerId: worker.workerId, tool: AgentTool.DEVICE, enabled: true });
      await share(worker, [shared.projectId]);
    }
  }, 60_000);

  afterEach(async () => {
    for (const active of turns.splice(0)) await active.stop();
  }, 20_000);

  afterAll(async () => {
    await source?.close();
    await mac?.close();
    await secondMac?.close();
    await gw?.close();
  }, 30_000);

  test("the source MCP discovers shared devices and keeps snapshot refs and batch input on the selected host", async () => {
    const t = await turn();
    expect(await t.tools()).toEqual(expect.arrayContaining(["acquire_device", "devices", "snapshot", "batch"]));
    const devices = objectsOf(parseObject(text(success(await t.call("devices"))))["devices"]);
    const matches = devices.filter((d) => d["name"] === simulator.name);
    expect(matches.map((d) => d["worker"]).sort()).toEqual(["Lab Mac", "Second Mac"]);
    expect(new Set(matches.map((d) => d["id"])).size).toBe(2);
    expect(devices.filter((d) => d["kind"] === "device").map((d) => d["name"])).toEqual([phone.name]);
    const id = str(matches.find((d) => d["worker"] === "Lab Mac")?.["id"]);
    const otherId = str(matches.find((d) => d["worker"] === "Second Mac")?.["id"]);
    const initial = mac.host.acquisitions.length;
    const otherAcquires = secondMac.host.acquisitions.length;
    expect((await t.call("acquire_device", { device: simulator.name })).isError).toBe(true);
    expect((await t.call("acquire_device", { device: privatePhone.id })).isError).toBe(true);
    expect(mac.host.acquisitions.length).toBe(initial);
    expect(secondMac.host.acquisitions.length).toBe(otherAcquires);
    const reservation = success(await t.call("acquire_device", { device: id, boot: false })).content[0];

    if (reservation?.type !== "text") throw new Error("Expected a device reservation in the first MCP text block");
    expect(parseObject(reservation.text)).toMatchObject({
      reserved: true,
      device: { id, worker: "Lab Mac", local: false },
      executionContext: { worker: "Lab Mac", workerId: mac.workerId, local: false },
    });
    expect(mac.host.acquisitions.slice(initial)).toEqual([simulator.id]);

    const preview = devicePreview(gw, t.threadId);
    let leaseId: string;

    try {
      const frame = await preview.read("frame");
      leaseId = frame.deviceLeaseId;
      expectBorrowedFrame(frame, mac, `${mac.workerId}/ios/${simulator.id}`);
      await gw.api.ackAgentPreview({ threadId: t.threadId, previewId: frame.previewId, frameId: frame.frameId });
      await expectLegacyDeviceStartRefused(gw, mac, t.threadId);
    } finally {
      await preview.close();
    }

    const before = mac.calls().length;
    const standby = secondMac.calls().length;
    expect(text(success(await t.call("snapshot")))).toContain("@e1 Continue");
    const mini = watchPreviewActivity(gw.api, t, AbortSignal.timeout(5000));

    try {
      expect(await mini.next()).toMatchObject({ done: false, value: undefined });
      expect(await mini.next()).toMatchObject({
        done: false,
        value: {
          settled: true,
          activity: { deviceLeaseId: leaseId, executorWorkerId: mac.workerId, deviceId: simulator.id },
        },
      });
    } finally {
      await mini.return(undefined);
    }

    expect((await t.call("click", { device: otherId, ref: "@e1" })).isError).toBe(true);
    success(await t.call("batch", { steps: [{ command: "click", input: { ref: "@e1" } }] }));
    const native = mac.calls().slice(before);
    expect(native.map((call) => call["name"])).toEqual(["snapshot", "batch"]);
    expect(native[1]?.["pid"]).toBe(native[0]?.["pid"]);

    for (const call of native) expect(call["args"]).toMatchObject({ udid: simulator.id, session: t.threadId });
    expect(objectOf(native[1]?.["args"])["steps"]).toEqual([
      { command: "click", input: { udid: simulator.id, session: t.threadId, platform: "ios", ref: "@e1" } },
    ]);
    success(await t.call("release_device"));
    expect(mac.host.lastRelease?.leaseId).toBe(leaseId);
    expect(secondMac.calls().length).toBe(standby);
  }, 30_000);

  test("All projects lets a future project use a shared simulator until the explicit selection resumes", async () => {
    const args = { device: selected(mac), boot: false };
    const acquisitions = mac.host.acquisitions.length;
    const native = mac.calls().length;
    await share(mac, [shared.projectId], true);

    try {
      const future = await turn(await project("Created after sharing"));
      const acquired = success(await future.call("acquire_device", args));
      expect(parseObject(text(acquired))).toMatchObject({
        reserved: true,
        executionContext: { workerId: mac.workerId, local: false },
      });
      expect(text(success(await future.call("snapshot")))).toContain("@e1 Continue");
      expect(mac.calls().slice(native)).toMatchObject([
        { name: "snapshot", args: { udid: simulator.id, session: future.threadId } },
      ]);
      success(await future.call("release_device"));
      expect(mac.host.acquisitions.slice(acquisitions)).toEqual([simulator.id]);

      await share(mac, [shared.projectId], false);
      const denied = await future.call("acquire_device", args);
      expect(denied.isError).toBe(true);
      expect(text(denied)).toContain("No connected worker currently grants Agent Device access to this thread");
      expect(mac.host.acquisitions.slice(acquisitions)).toEqual([simulator.id]);

      const explicit = await turn();
      success(await explicit.call("acquire_device", args));
      success(await explicit.call("release_device"));
      expect(mac.host.acquisitions.slice(acquisitions)).toEqual([simulator.id, simulator.id]);
    } finally {
      await share(mac, [shared.projectId], false);
    }
  }, 30_000);

  test("a saved ADB address cannot share a replacement phone and remains usable by the host's own thread", async () => {
    const target = { workerId: mac.workerId, tool: AgentTool.DEVICE };
    const sharedProject = { projectId: shared.projectId };
    const replacement = { ...wirelessPhone, name: "Replacement Pixel" };
    const file = join(mac.dir, "bin", "devices.json");
    const address = wirelessPhone.id;
    const qualified = `${mac.workerId}:${address}`;

    const view = async () =>
      (await gw.api.getOverview({})).workers
        .find((w) => w.id === mac.workerId)
        ?.agentTools.find((item) => item.tool?.tool === AgentTool.DEVICE);

    const list = async (t: Awaited<ReturnType<typeof turn>>) =>
      objectsOf(parseObject(text(success(await t.call("devices"))))["devices"]);

    // A previous version stored the transport address when a different phone occupied it.
    await gw.api.refreshAgentTools({ workerId: mac.workerId });
    expect((await view())?.tool?.deviceInventory?.devices.find((d) => d.id === address)?.name).toBe(wirelessPhone.name);
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE workers SET capabilities=jsonb_set(capabilities,
        '{deviceSharing,physicalDeviceIds}', capabilities#>'{deviceSharing,physicalDeviceIds}' || jsonb_build_array(${address}::text))
        WHERE id=${mac.workerId}::uuid`,
      ),
    );

    try {
      writeFileSync(file, JSON.stringify([...labDevices.filter((d) => d.id !== address), replacement]));
      await gw.api.refreshAgentTools({ workerId: mac.workerId });
      const updated = await view();
      expect(updated?.tool?.deviceInventory?.devices.find((d) => d.id === address)?.name).toBe(replacement.name);
      expect(sharingChoices(updated!, []).physical.find((choice) => choice.id === address)?.checked).toBe(true);
      const remote = await turn();
      const before = mac.host.acquisitions.length;
      expect((await list(remote)).some((device) => device["id"] === qualified)).toBe(false);
      const denied = await remote.call("acquire_device", { device: qualified });
      expect(denied.isError).toBe(true);
      expect(text(denied)).toContain("No eligible device");
      expect(mac.host.acquisitions.length).toBe(before);
      success(await remote.call("acquire_device", { device: `${mac.workerId}:${phone.id}` }));
      success(await remote.call("release_device"));

      await share(mac, [shared.projectId]);
      expect(sharingChoices((await view())!, []).physical.some((choice) => choice.id === address)).toBe(false);

      const rejected = await gw.api
        .setAgentToolEnabled({
          ...target,
          deviceSharing: { projectIds: [shared.projectId], physicalDeviceIds: [phone.id, address] },
        })
        .then(() => undefined, ConnectError.from);

      expect(rejected?.code).toBe(Code.FailedPrecondition);

      const workspace = (await gw.api.createWorkspace({ ...sharedProject, workerId: mac.workerId, rootPath: mac.dir }))
        .workspace!;

      const local = await turn({ ...sharedProject, workspaceId: workspace.id });
      const devices = await list(local);
      expect(devices.find((d) => d["id"] === qualified)).toMatchObject({ local: true, name: replacement.name });
      expect(devices.some((d) => d["worker"] === "Second Mac" && d["local"] === false)).toBe(true);
      success(await local.call("acquire_device", { device: qualified }));
      success(await local.call("release_device"));
      expect(mac.host.acquisitions.slice(before)).toEqual([phone.id, address]);
    } finally {
      writeFileSync(file, JSON.stringify(labDevices));
      await share(mac, [shared.projectId]);
      await gw.api.refreshAgentTools({ workerId: mac.workerId });
    }
  }, 30_000);

  test("a build reaches the selected host once by content and the capture returns to the source thread", async () => {
    const t = await turn();
    const build = "Demo.app";
    const binary = randomBytes(1024 * 1024 + 101);
    const bytes = buildApp(build, binary);
    const digest = createHash("sha256").update(binary).digest("hex");
    success(await t.call("acquire_device", { device: android.id }));
    const exports = source.host.sourceExports;
    expect((await t.call("install", { appPath: build })).isError).toBe(true);
    expect(source.host.sourceExports).toBe(exports);
    success(await t.call("release_device"));
    success(await t.call("acquire_device", { device: selected(mac) }));
    const bytesBefore = mac.host.receivedBytes;
    const reads = source.host.readBatches;
    const before = mac.calls().length;
    success(await t.call("install", { appPath: build }));
    expect(mac.host.receivedBytes - bytesBefore).toBe(bytes);
    const sent = source.host.readBatches;
    expect(sent).toBeGreaterThan(reads);
    success(await t.call("install", { appPath: build }));
    expect(source.host.readBatches).toBe(sent);
    expect(mac.host.receivedBytes - bytesBefore).toBe(bytes);
    const installs = mac.calls().slice(before);
    expect(installs).toHaveLength(2);

    for (const call of installs) {
      expect(call).toMatchObject({ name: "install", sha256: digest, executable: true, args: { udid: simulator.id } });
      expect(str(objectOf(call["args"])["appPath"]).startsWith(mac.dir + sep)).toBe(true);
    }

    const shot = success(await t.call("screenshot"));
    const path = str(parseObject(text(shot))["path"]);
    expect(path.startsWith(join(source.host.attachmentsRoot, t.threadId) + sep)).toBe(true);
    expect(shot.structuredContent).toMatchObject({ path, outPath: path });
    expect(readFileSync(path)).toEqual(frame);
    const capture = mac.calls().at(-1);
    expect(capture).toMatchObject({ name: "screenshot", args: { udid: simulator.id } });
    expect(str(objectOf(capture?.["args"])["path"]).startsWith(mac.dir + sep)).toBe(true);
    expect(JSON.stringify(shot)).not.toContain(mac.dir);
    success(await t.call("release_device"));
  }, 30_000);

  test("implicit install and open tell the model where the app runs and how to reach a server on the thread worker", async () => {
    const appPath = "Location.app";
    const app = "dev.example.demo";
    buildApp(appPath, Buffer.from("location build"));
    await share(mac, []);

    try {
      const t = await turn();
      const before = secondMac.calls().length;
      const acquisitions = secondMac.host.acquisitions.length;
      const installed = success(await t.call("install", { appPath }));
      expect(installed.content[0]).toEqual({ type: "text", text: "Installed the application." });
      const note = installed.content[1];

      if (note?.type !== "text") throw new Error("Missing model-visible execution context after implicit install");
      const location = objectOf(parseObject(note.text)["executionContext"]);
      expect(location).toMatchObject({ worker: "Second Mac", workerId: secondMac.workerId, local: false });
      const hint = str(location["networkHint"]);
      expect(hint).toMatch(/localhost[^.]*\b(?:device|simulator)\b/i);
      expect(hint).toMatch(/thread(?:['’]s)? worker[^.]*reachable address/i);
      expect(hint).toMatch(/loopback[^.]*tunnel/i);

      const opened = parseObject(text(success(await t.call("open", { app }))));
      expect(opened).toMatchObject({ app, foreground: true, executionContext: location });
      const native = secondMac.calls().slice(before);
      expect(native).toMatchObject([
        { name: "install", args: { udid: simulator.id, session: t.threadId } },
        { name: "open", args: { udid: simulator.id, session: t.threadId, app } },
      ]);
      expect(secondMac.host.acquisitions.slice(acquisitions)).toEqual([simulator.id]);
      success(await t.call("release_device"));

      const rootPath = join(mac.dir, "local-app");
      mkdirSync(rootPath);

      const workspace = (
        await gw.api.createWorkspace({ projectId: shared.projectId, workerId: mac.workerId, rootPath })
      ).workspace!;

      const local = await turn({ projectId: shared.projectId, workspaceId: workspace.id });
      const localApp = "com.apple.mobilesafari";
      const localNative = mac.calls().length;
      const localOpen = success(await local.call("open", { app: localApp, device: selected(mac) }));
      expect(localOpen.content).toEqual([{ type: "text", text: JSON.stringify({ app: localApp, foreground: true }) }]);
      expect(mac.calls().slice(localNative)).toMatchObject([
        { name: "open", args: { udid: simulator.id, session: local.threadId } },
      ]);
      success(await local.call("release_device"));
    } finally {
      await share(mac, [shared.projectId]);
    }
  }, 30_000);

  test("removing the target project grant cancels a pending install and a restored grant cannot revive its approval", async () => {
    const t = await turn(shared, PermissionMode.ASK);
    const appPath = "Approval.app";
    buildApp(appPath, Buffer.from("build"));
    const before = mac.calls().length;
    const bytesBefore = mac.host.receivedBytes;
    const controller = new AbortController();
    const install = t.call("install", { device: selected(mac), appPath }, controller.signal);
    const pending = () => gw.runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(t.threadId)));

    try {
      const prompts = await eventually(pending, (list) => list.length > 0);
      expect(prompts).toHaveLength(1);
      const prompt = prompts[0]!;
      expect(parseObject(prompt.requestJson)["input"]).toMatchObject({
        worker: "Lab Mac",
        device: simulator.name,
        build: appPath,
      });
      await share(mac, []);
      await share(mac, [shared.projectId]);
      expect((await install).isError).toBe(true);
      expect(await pending()).toHaveLength(0);

      const late = await gw.api
        .answerInteraction({ requestId: prompt.requestId, allow: true })
        .then(() => undefined, ConnectError.from);

      expect(late?.code).toBe(Code.FailedPrecondition);
      expect(mac.calls().length).toBe(before);
      expect(mac.host.receivedBytes).toBe(bytesBefore);
    } finally {
      controller.abort();
      await install.catch(() => {});
      await share(mac, [shared.projectId]);
    }
  }, 30_000);

  test("revoking and restoring the target grant during final audit withholds the native result from the source link", async () => {
    const t = await turn();
    success(await t.call("acquire_device", { device: selected(mac) }));
    const snapshot = routeRequest(t, "snapshot", {});
    const before = mac.calls().length;

    const query = <A extends object>(statement: string, params: readonly string[] = []) =>
      gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(statement, params)));

    await query(`CREATE FUNCTION pause_snapshot_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(829314, 1); RETURN NEW; END $$`);
    await query(`CREATE TRIGGER pause_snapshot_audit BEFORE INSERT ON audit_log FOR EACH ROW
      WHEN (NEW.action='device.route' AND NEW.details->>'tool'='snapshot' AND NEW.details->>'outcome'='completed')
      EXECUTE FUNCTION pause_snapshot_audit()`);

    const locked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    const holder = gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SELECT pg_advisory_xact_lock(829314, 1)`;
            locked.resolve();
            yield* Effect.promise(() => release.promise);
          }),
        ),
      ),
    );

    void holder.catch(locked.reject);
    let pending: ReturnType<typeof source.sendCall> | undefined;

    try {
      await locked.promise;
      pending = source.sendCall(snapshot);

      const waiting = await eventually(
        () =>
          query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid=829314 AND objid=1
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`),
        (rows) => rows.length === 1,
      );

      expect(waiting).toHaveLength(1);
      expect(mac.calls().slice(before)).toMatchObject([{ name: "snapshot" }]);
      await share(mac, []);
      await share(mac, [shared.projectId]);
      release.resolve();

      const reply = await pending;
      expect(reply).toMatchObject({ callId: snapshot.callId, isError: true, resultJson: "" });
      expect(reply.content).toContain("action may have run");
      expect(reply.content).not.toContain("@e1 Continue");

      const audit = await query(
        `SELECT details->>'outcome' AS outcome FROM audit_log
        WHERE action='device.route' AND details->>'callId'=$1 ORDER BY id`,
        [snapshot.callId],
      );

      expect(audit).toEqual([{ outcome: "admitted" }, { outcome: "completed" }, { outcome: "uncertain" }]);
    } finally {
      release.resolve();
      await Promise.allSettled([holder, pending]);
      await query("DROP TRIGGER pause_snapshot_audit ON audit_log");
      await query("DROP FUNCTION pause_snapshot_audit()");
      await share(mac, [shared.projectId]);
    }
  }, 30_000);

  test("a queued WorkerLink result rechecks the target grant before leaving the gateway", async () => {
    const t = await turn();
    success(await t.call("acquire_device", { device: selected(mac) }));
    const snapshot = routeRequest(t, "snapshot", {});
    const link = gw.core.link.connections.get(source.workerId)!;
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const blockerId = crypto.randomUUID();
    const cancelBlocker = new AbortController();

    // Hold the front of the actual source stream. B is still free to complete the native call.
    const blocker = link.sendAuthorizedResult(
      blockerId,
      AbortSignal.any([cancelBlocker.signal, AbortSignal.timeout(10_000)]),
      {
        authorize: () => {
          started.resolve();

          return release.promise;
        },
        read: () => create(AgentToolResultSchema, { callId: blockerId }),
      },
    );

    void blocker.catch(started.reject);
    const outbound = spyOn(link, "sendAuthorizedResult");
    let pending: ReturnType<typeof source.sendCall> | undefined;

    const enable = (enabled: boolean) =>
      gw.runtime.runPromise(saveToolEnabled(gw.userId, mac.workerId, AgentTool.DEVICE, enabled));

    try {
      await started.promise;
      pending = source.sendCall(snapshot);
      const queued = await eventually(async () => outbound.mock.calls.some(([id]) => id === snapshot.callId), Boolean);
      expect(queued).toBe(true);
      // Apply the persisted grant change without this broker's invalidation callback, as on a second gateway.
      expect(await enable(false)).toBe("changed");
      expect(await enable(true)).toBe("changed");
      cancelBlocker.abort();
      const reply = await pending;
      expect(reply).toMatchObject({ callId: snapshot.callId, isError: true, resultJson: "" });
      expect(reply.content).toContain("action may have run");
      expect(reply.content).not.toContain("@e1 Continue");
    } finally {
      cancelBlocker.abort();
      release.resolve();
      await Promise.allSettled([blocker, pending]);
      outbound.mockRestore();
      await enable(true);
    }
  }, 30_000);

  test("the gateway binds the call to the source, active turn and granted project", async () => {
    const allowed = await turn();
    const denied = await turn(other);
    const readOnly = await turn(shared, PermissionMode.READ_ONLY);
    expect(denied.hasDevice).toBe(false);
    const args = { device: selected(mac), boot: false };
    const before = mac.host.acquisitions.length;
    expect((await source.sendCall(routeRequest(denied, "acquire_device", args))).isError).toBe(true);
    expect((await source.sendCall(routeRequest(readOnly, "acquire_device", args))).isError).toBe(true);
    expect((await secondMac.sendCall(routeRequest(allowed, "acquire_device", args))).isError).toBe(true);
    expect(
      (
        await source.sendCall(
          routeRequest({ threadId: allowed.threadId, turnId: denied.turnId }, "acquire_device", args),
        )
      ).isError,
    ).toBe(true);
    expect(mac.host.acquisitions.length).toBe(before);
    success(await allowed.call("acquire_device", args));
    success(await allowed.call("release_device"));
    await allowed.stop();
    expect((await source.sendCall(routeRequest(allowed, "acquire_device", args))).isError).toBe(true);
    expect(mac.host.acquisitions.slice(before)).toEqual([simulator.id]);
  }, 30_000);

  test("a lost gesture reply reports uncertainty and redelivery cannot act on either identical simulator", async () => {
    const t = await turn();
    success(await t.call("acquire_device", { device: selected(secondMac) }));
    const before = secondMac.calls().length;
    const standby = mac.calls().length;
    const click = routeRequest(t, "click", { x: 12, y: 19 });
    secondMac.host.loseNextClickReply = true;

    try {
      const reply = await source.sendCall(click);
      expect(reply.isError).toBe(true);
      expect(reply.content).toMatch(/outcome|may have run/i);
      expect(secondMac.host.loseNextClickReply).toBe(false);
      expect(secondMac.calls().slice(before)).toMatchObject([
        { name: "click", args: { udid: simulator.id, x: 12, y: 19 } },
      ]);
      const replay = await source.sendCall(click);
      expect(replay.isError).toBe(true);
      expect(replay.content).toMatch(/already|repeat/i);
    } finally {
      secondMac.host.loseNextClickReply = false;
      await secondMac.reconnect();
    }

    expect((await source.sendCall(click)).isError).toBe(true);
    expect(secondMac.calls().length).toBe(before + 1);
    expect(mac.calls().length).toBe(standby);
  }, 30_000);

  test("replacing the source link frees the target and fences a delayed gesture and release after reacquisition", async () => {
    const t = await turn();
    const args = { device: selected(mac) };
    success(await t.call("acquire_device", args));
    success(await t.call("click", { x: 30, y: 40 }));
    const old = mac.host.lastClick!;
    expect(old.threadId).toBe(t.threadId);
    await source.reconnect();

    const released = await eventually(
      async () => mac.host.lastRelease,
      (cmd) => cmd?.leaseId === old.leaseId,
    );

    expect(released?.leaseId).toBe(old.leaseId);
    success(await t.call("acquire_device", args));
    const link = gw.core.link.connections.get(mac.workerId)!;
    const before = mac.calls().length;
    const stale = await link.sendCommand({ case: "remoteDevice", value: old });
    expect(stale).toMatchObject({ ok: false, errorCode: "REMOTE_DEVICE_LEASE_LOST" });
    await link.sendCommand({ case: "remoteDevice", value: released! });
    expect(text(success(await t.call("snapshot")))).toContain("@e1");
    expect(
      mac
        .calls()
        .slice(before)
        .map((call) => call["name"]),
    ).toEqual(["snapshot"]);
    success(await t.call("release_device"));
  }, 30_000);

  test("manual Device Preview discovers targets without a turn and fences input and ACKs across a new lease", async () => {
    const { thread } = await gw.api.createThread({
      ...shared,
      provider: Provider.CODEX,
      title: "Manual Device Preview",
    });

    const threadId = thread!.id;

    const ready = await eventually(
      () => gw.api.getThread({ threadId }),
      (view) => view.thread?.status === "idle",
    );

    expect(ready.thread?.status).toBe("idle");
    const watches: ReturnType<typeof devicePreview>[] = [];

    const open = (target?: AgentPreviewTarget) => {
      const watch = devicePreview(gw, threadId, target);
      watches.push(watch);

      return watch;
    };

    const ack = ({ previewId, frameId }: AgentPreviewEvent) => gw.api.ackAgentPreview({ threadId, previewId, frameId });

    const type = (previewId: string, text: string) =>
      gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "text", text }] });

    const acquisitions = [mac, secondMac].map((worker) => worker.host.acquisitions.length);
    const otherLinks = [source, secondMac].map((worker) => spyOn(worker.host.previews, "accept"));
    const targetLink = spyOn(mac.host.previews, "accept");

    const receivedAck = ({ previewId, frameId }: AgentPreviewEvent) =>
      mac.previewAcks.some((ack) => ack.previewId === previewId && ack.frameId === frameId);

    const native = mac.calls().length;

    const typed = () =>
      mac
        .calls()
        .slice(native)
        .filter((call) => call["name"] === "type");

    try {
      const passive = open();

      const inventory = await passive.read(
        "ready",
        (event) => event.targets.filter((item) => item.deviceId === simulator.id).length >= 2,
      );

      expect(inventory.previewId).toBe("");
      const twins = inventory.targets.filter((item) => item.deviceId === simulator.id);
      expect(twins.map((item) => item.deviceWorkerId).sort()).toEqual([mac.workerId, secondMac.workerId].sort());
      expect(new Set(twins.map((item) => item.id)).size).toBe(2);
      expect(inventory.targets.some((item) => item.deviceId === privatePhone.id)).toBe(false);
      expect(inventory.targets.every((item) => !item.deviceLeaseId)).toBe(true);
      expect([mac, secondMac].map((worker) => worker.host.acquisitions.length)).toEqual(acquisitions);
      expect(targetLink.mock.calls).toHaveLength(0);
      await passive.close();

      const target = twins.find((item) => item.deviceWorkerId === mac.workerId)!;
      const firstWatch = open(target);
      const first = await firstWatch.read("frame");
      expectBorrowedFrame(first, mac, target.id);
      expect(targetLink.mock.calls[0]?.[0].kind).toMatchObject({ case: "start", value: { maxFps: 60 } });
      await type(first.previewId, "first viewer");
      await ack(first);
      const outstanding = await firstWatch.read("frame");
      expect(outstanding.frameId).toBeGreaterThan(first.frameId);
      expect(outstanding.previewId).toBe(first.previewId);
      expect(receivedAck(first)).toBe(true);

      const firstInput = await eventually(
        async () => typed(),
        (calls) => calls.length > 0,
      );

      expect(firstInput).toMatchObject([{ args: { session: threadId, udid: simulator.id, text: "first viewer" } }]);

      await share(mac, []);

      const release = await eventually(
        async () => mac.host.lastRelease,
        (cmd) => cmd?.leaseId === first.deviceLeaseId,
      );

      expect(release?.leaseId).toBe(first.deviceLeaseId);
      await share(mac, [shared.projectId]);
      const reopened = open();
      await reopened.read("ready", (event) => event.targets.some((item) => item.id === target.id));
      await reopened.close();
      const next = await open(target).read("frame");
      expectBorrowedFrame(next, mac, target.id);
      expect(next.deviceLeaseId).not.toBe(first.deviceLeaseId);
      expect(next.previewId).not.toBe(first.previewId);
      const stalePin = open({ ...target, deviceLeaseId: first.deviceLeaseId });
      expect((await stalePin.read("frame").then(() => undefined, ConnectError.from))?.code).toBe(
        Code.FailedPrecondition,
      );
      const staleAck = await ack(outstanding).then(() => undefined, ConnectError.from);
      expect(staleAck?.code).toBe(Code.NotFound);
      const staleInput = await type(first.previewId, "stale viewer").then(() => undefined, ConnectError.from);
      expect(staleInput?.code).toBe(Code.NotFound);
      await ack(next);
      await type(next.previewId, "current viewer");

      const inputs = await eventually(
        async () => typed(),
        (calls) => calls.some((call) => objectOf(call["args"])["text"] === "current viewer"),
      );

      expect(inputs.map((call) => call["args"])).toEqual(
        ["first viewer", "current viewer"].map((text) => ({ session: threadId, udid: simulator.id, text })),
      );
      expect(receivedAck(next)).toBe(true);
      expect(receivedAck(outstanding)).toBe(false);
      await expectRotatedDeviceTargetRefused(gw, threadId, next);

      for (const link of otherLinks) expect(link.mock.calls).toHaveLength(0);
    } finally {
      for (const watch of watches) await watch.close();
      targetLink.mockRestore();

      for (const link of otherLinks) link.mockRestore();
      await share(mac, []);
      await share(mac, [shared.projectId]);
    }
  }, 30_000);
});
