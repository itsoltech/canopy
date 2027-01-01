import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentTool, Provider, RunAgentToolSchema, type RunAgentTool } from "@canopy/contracts";
import { AGENT_BUS, CONFIG_SYNC, qualifyId, REMOTE_THREADS } from "@canopy/domain/computers";
import { parseJson } from "@canopy/domain/json";
import { BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { remoteServe, sharedHost, uiHandlers } from "@canopy/gateway/api";
import type { BotModel } from "../../apps/gateway/src/bots/types.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { runBotAutomation } from "../../apps/gateway/src/core/bot-automation-transport.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { setModules } from "./support/module-settings.ts";

const id = () => Bun.randomUUIDv7();
const sim = { id: id(), name: "Test simulator", kind: "simulator", platform: "ios", booted: true };
const stopped = { ...sim, name: "Stopped simulator", id: id(), booted: false };
const phone = { ...sim, name: "Test phone", kind: "device", id: id() };
const busy = { ...sim, name: "Busy simulator", id: id(), busy: true };
const devices = [sim, stopped, phone, busy];
const capabilities = ["agent_tools_v1", BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY];
const ready = { installed: true, ready: true, screenshot: true };
const browser = { ...ready, tool: AgentTool.BROWSER, version: "0.43.0" };
const device = { ...ready, tool: AgentTool.DEVICE, version: "0.21.37" };
const url = "https://example.test/guide";

async function link(gw: ScriptedTestGateway, features?: string[]) {
  const handlers = uiHandlers(gw.core);

  const links = linkedComputers({
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
    core: gw.core,
    ...(features && { capabilities: features }),
    serve: remoteServe(handlers, gw.core),
    shared: sharedHost(gw.core, handlers),
  });

  gw.core.computers = links;
  gw.core.network = links.options.network;
  await links.start();

  return links;
}

async function pair(a: ScriptedTestGateway, b: ScriptedTestGateway, features?: string[]) {
  const home = a.core.computers!;
  const other = await link(b, features);
  const node = other.hello().nodeId;
  const invitation = await home.createPairing(true);
  await other.pair(home.addresses[0]!, invitation.code, true);
  expect(await eventually(async () => home.canCall(node) && other.canCall(home.hello().nodeId), Boolean)).toBe(true);

  return qualifyId(b.workerId, node);
}

const operations = (gw: ScriptedTestGateway) =>
  gw.worker.commands.flatMap((c) => (c.case === "runAgentTool" ? [c.value] : []));

async function prepare(gw: ScriptedTestGateway) {
  gw.worker.link.send({ case: "agentToolsReport", value: { tools: [browser, device] } });

  const reported = await eventually(
    async () => (await gw.core.overview()).workers.find((w) => w.id === gw.workerId)?.agentTools.length,
    (count) => count === 2,
  );

  expect(reported).toBe(2);

  for (const info of [browser, device])
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: info.tool, enabled: true });
}

describe("bot Browser and Device across a direct gateway link", () => {
  let a: ScriptedTestGateway;
  let b: ScriptedTestGateway;
  let workerId: string;
  let model: BotModel;
  let botId: string;

  const share = (noProject: boolean, physicalDeviceIds: string[] = []) =>
    b.api.setAgentToolEnabled({
      workerId: b.workerId,
      tool: AgentTool.DEVICE,
      deviceSharing: { noProject, physicalDeviceIds },
    });

  const chat = () => a.core.bots.run((s) => s.conversation(a.userId, botId));

  const tools = async () =>
    (await a.core.linkedAgents.overview("bot-automation")).workers.find((w) => w.id === workerId)!.agentTools;

  const revision = async (tool: AgentTool) => (await tools()).find((t) => t.tool?.tool === tool)!.botGrantRevision;
  const run = (op: RunAgentTool, grant: string) => runBotAutomation(a.core, workerId, op, undefined, grant);

  beforeAll(async () => {
    a = await startScriptedSqliteTestGateway({ role: "desktop", botModel: (input) => model(input) });
    b = await startScriptedSqliteTestGateway({ role: "desktop", worker: { hello: { capabilities, scratchRoot: "" } } });
    b.worker.handlers.set("remoteDevice", (command, respond) => {
      if (!("action" in command) || command.action !== "inventory") throw new Error("Missing inventory probe");
      respond(true, { remoteDevice: { inventory: { devices, checkedAt: timestampNow() } } });
    });
    b.worker.handlers.set("runAgentTool", (op, respond) => {
      if (!("operation" in op)) throw new Error("Missing automation command");
      respond(true, { agentTool: { operation: op.operation, text: "Control @e12~s4" } });
    });
    await prepare(b);
    await share(true);
    await link(a);
    workerId = await pair(a, b);
    await setModules(b, "bots");
    botId = (
      await a.api.createBot({
        clientRequestId: id(),
        configuration: {
          name: "Studio",
          shape: "round",
          color: "#238659",
          workerId: a.workerId,
          provider: Provider.CODEX,
          providerInstance: "native",
          model: "gpt-6.1-sol",
          webAccess: true,
          approvalPolicy: "full_access",
          threadPermission: "ask",
        },
      })
    ).bot!.id;
    a.core.bots.start();
  }, 30_000);

  afterAll(async () => {
    await a?.core.bots.stop();
    await a?.core.computers?.close();
    await b?.core.computers?.close();
    await b?.close();
    await a?.close();
  });

  test("cold discovery, independent approvals and per-card cleanup need no thread on the target", async () => {
    const prompt = "Check the guide and inspect the simulator";
    const probes = () => b.worker.commands.filter((c) => c.case === "remoteDevice");
    expect(probes()).toHaveLength(0);
    const results: string[] = [];
    const scope = { worker_id: workerId, platform: sim.platform, device_id: sim.id };
    model = async (input) => {
      if (lastInput(input) !== prompt) return reply("Received");
      const last = input.messages.at(-1)!;

      if (last.role !== "tool") return tool("list_workers");
      results.push(last.text);

      if (results.length === 1) return tool("use_browser", { worker_id: workerId, operation: "open", target: url });

      if (results.length === 2) return tool("use_device", { ...scope, operation: "snapshot" });

      if (results.length === 3 && last.text.includes("@e12~s4"))
        return tool("use_device", { ...scope, operation: "click", target: "@e12~s4" });

      return reply("Finished");
    };

    const { turnId } = await a.api.sendBotMessage({ botId, text: prompt, clientRequestId: id() });
    const sessions: string[] = [];

    for (const kind of ["browser", "device"]) {
      const card = await eventually(
        async () => (await chat()).approvals.find((c) => c.turnId === turnId && c.status === "pending"),
        Boolean,
      );

      expect(card?.ruleOptions[0], results.join(" ")).toMatchObject({ kind, targetId: workerId });
      expect(operations(b)).toHaveLength(sessions.length);
      sessions.push(kind + "-" + card!.id);
      await a.api.answerBotApproval({ approvalId: card!.id, approve: true });
    }

    expect(parseJson(results[0]!)).toContainEqual(
      expect.objectContaining({
        id: workerId,
        direct_tools: expect.objectContaining({ browser: "ready", device: "ready" }),
        devices: [
          { device_id: sim.id, name: sim.name, platform: sim.platform, kind: sim.kind, busy: false },
          { device_id: busy.id, name: busy.name, platform: busy.platform, kind: busy.kind, busy: true },
        ],
      }),
    );
    expect(
      await eventually(
        async () => results.length,
        (n) => n === 4,
      ),
    ).toBe(4);
    expect((await eventually(chat, (c) => !c.working)).working).toBe(false);

    const sent = await eventually(
      async () => operations(b),
      (ops) => ops.length >= 5,
    );

    expect(sent.slice(0, 3)).toMatchObject([
      { tool: AgentTool.BROWSER, operation: "open", target: url, session: sessions[0], showBrowserWindow: false },
      { tool: AgentTool.DEVICE, operation: "snapshot", deviceId: sim.id, session: sessions[1] },
      { tool: AgentTool.DEVICE, operation: "click", target: "@e12~s4", deviceId: sim.id, session: sessions[1] },
    ]);
    expect(
      sent
        .slice(3)
        .map((op) => [op.operation, op.session])
        .sort(),
    ).toEqual(sessions.map((session) => ["release", session]));
    expect(probes()).toHaveLength(1);
    expect(operations(a)).toHaveLength(0);
    expect(a.worker.created).toEqual([]);
    expect(b.worker.created).toEqual([]);
  }, 20_000);

  test("the worker home enforces exact booted IDs, physical sharing, No project and revision continuity", async () => {
    const before = operations(b).length;
    const session = "device-" + id();

    const op = create(RunAgentToolSchema, {
      tool: AgentTool.DEVICE,
      operation: "snapshot",
      session,
      deviceId: phone.id,
      platform: phone.platform,
    });

    const prior = await revision(AgentTool.DEVICE);

    for (const deviceId of [phone.id, stopped.id, id()])
      expect(await failure(run({ ...op, deviceId }, prior))).toContain("running device shared");
    expect(await failure(run({ ...op, deviceId: sim.id, platform: "android" }, prior))).toContain(
      "running device shared",
    );
    expect(await failure(run({ ...op, deviceId: busy.id }, prior))).toContain("device is busy");
    expect(operations(b)).toHaveLength(before);
    await share(true, [phone.id]);
    const entry = (await tools()).find((t) => t.tool?.tool === AgentTool.DEVICE)!;
    expect(entry.botGrantRevision).toBe(entry.sharingRevision);
    expect(entry.botGrantRevision).not.toBe(prior);
    expect(await failure(run(op, prior))).toContain("Automation access changed");
    const grant = entry.botGrantRevision;
    expect((await run(op, grant)).text).toContain("@e12");
    expect(await failure(run({ ...op, operation: "release", deviceId: sim.id }, grant))).toContain(
      "another grant or device",
    );
    await share(false, [phone.id]);
    const blocked = await revision(AgentTool.DEVICE);
    expect(await failure(run(op, blocked))).toContain("No project");
    await share(true, [phone.id]);
    expect(await failure(run(op, grant))).toContain("Automation access changed");
    expect(operations(b).slice(before)).toMatchObject([
      { operation: "snapshot", session, deviceId: phone.id },
      { operation: "release", session, deviceId: phone.id },
    ]);
  }, 15_000);

  test("Browser revocation during startup discards late output and closes only the bot session", async () => {
    const grant = await revision(AgentTool.BROWSER);
    const session = "browser-" + id();
    const op = create(RunAgentToolSchema, { tool: AgentTool.BROWSER, operation: "open", session, target: url });
    const before = operations(b).length;

    const toggle = (enabled: boolean) =>
      b.api.setAgentToolEnabled({ tool: AgentTool.BROWSER, workerId: b.workerId, enabled });

    const cleanup = { ...op, operation: "release", target: "" };
    expect(await failure(run({ ...cleanup, session: id() }, grant))).toContain("Invalid bot automation session");
    expect(await failure(b.api.runAgentTool({ workerId: b.workerId, operation: op }))).toContain(
      "matching bot automation grant",
    );
    const standard = { ...op, session: "settings" };
    await b.api.runAgentTool({ workerId: b.workerId, operation: standard });
    const handler = b.worker.handlers.get("runAgentTool")!;
    let deliver: (() => void) | undefined;
    b.worker.handlers.set("runAgentTool", (command, respond) => {
      if (!("operation" in command)) throw new Error("Missing Browser operation");

      if (command.operation === "release") return respond(true, { agentTool: { operation: "release" } });
      deliver = () => respond(true, { agentTool: { operation: "open", text: "Late test output" } });
    });
    const pending = failure(run(op, grant));

    try {
      expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
      await toggle(false);
      await toggle(true);
    } finally {
      deliver?.();
      b.worker.handlers.set("runAgentTool", handler);
    }

    expect(await pending).toContain("Automation access changed");
    expect(await revision(AgentTool.BROWSER)).not.toBe(grant);
    expect(await failure(run(op, grant))).toContain("Automation access changed");
    expect((await run(cleanup, grant)).operation).toBe("release");
    expect(operations(b).slice(before)).toMatchObject([
      { operation: "open", session: "settings" },
      { operation: "open", session },
      { operation: "release", session, target: "" },
    ]);
  }, 15_000);

  test("a replacement worker must report support and a release during discovery prevents a late Device tap", async () => {
    const target = await b.addWorker("Device lab");
    const remote = qualifyId(target.workerId, b.core.computers!.hello().nodeId);

    const connect = (features: string[]) =>
      b.connect(target.workerId, target.credential, undefined, { hello: { capabilities: features } });

    const old = await connect(["agent_tools_v1", REMOTE_DEVICE_CAPABILITY]);
    const entry = async () => (await b.core.overview()).workers.find((w) => w.id === target.workerId)?.agentTools[0];
    const request = { workerId: target.workerId, tool: AgentTool.DEVICE };

    const op = create(RunAgentToolSchema, {
      tool: AgentTool.DEVICE,
      operation: "click",
      target: "@e1",
      session: "device-" + id(),
      platform: sim.platform,
      deviceId: sim.id,
    });

    const dispatch = (operation: RunAgentTool, revision: string) =>
      runBotAutomation(a.core, remote, operation, undefined, revision);

    try {
      old.link.send({ case: "agentToolsReport", value: { tools: [device] } });
      expect((await eventually(entry, Boolean))?.tool?.tool).toBe(AgentTool.DEVICE);
      await b.api.setAgentToolEnabled({ ...request, enabled: true });
      await b.api.setAgentToolEnabled({ ...request, deviceSharing: { noProject: true } });
      const unsupported = await entry();
      expect(unsupported?.botGrantRevision).toBe("");
      expect(await failure(dispatch(op, unsupported!.sharingRevision))).toContain("Automation access changed");
      expect(old.commands.some((c) => c.case === "runAgentTool")).toBe(false);
    } finally {
      old.link.close();
    }

    const current = await connect(capabilities);
    let deliver: (() => void) | undefined;
    current.handlers.set("remoteDevice", (_command, respond) => {
      deliver = () => respond(true, { remoteDevice: { inventory: { devices: [sim], checkedAt: timestampNow() } } });
    });

    try {
      current.link.send({ case: "agentToolsReport", value: { tools: [{ ...device, detail: "Current device list" }] } });
      const replacement = await eventually(entry, (e) => e?.tool?.detail === "Current device list");
      expect(replacement?.tool?.detail).toBe("Current device list");
      const grant = replacement!.botGrantRevision;
      expect(grant).toBe(replacement!.sharingRevision);
      const pending = failure(dispatch(op, grant));

      try {
        expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
        const release = await dispatch({ ...op, operation: "release", target: "" }, grant);
        expect(release.operation).toBe("release");
      } finally {
        deliver?.();
      }

      expect(await pending).toContain("automation session ended");
      expect(current.commands.some((c) => c.case === "runAgentTool")).toBe(false);
    } finally {
      current.link.close();
    }
  }, 15_000);

  test("a linked home without bot automation revision support cannot receive a bot operation", async () => {
    const legacy = await startScriptedSqliteTestGateway({ role: "desktop", worker: { hello: { capabilities } } });

    try {
      await prepare(legacy);
      const target = await pair(a, legacy, [REMOTE_THREADS, CONFIG_SYNC, AGENT_BUS]);

      const op = create(RunAgentToolSchema, {
        tool: AgentTool.BROWSER,
        operation: "open",
        session: "browser-" + id(),
        target: url,
      });

      const { workers } = await legacy.core.overview();

      const grant = workers
        .find((w) => w.id === legacy.workerId)!
        .agentTools.find((t) => t.tool?.tool === AgentTool.BROWSER)!.botGrantRevision;

      const listed = (await a.core.linkedAgents.overview("bot-automation")).workers.find((w) => w.id === target);
      expect(listed?.agentTools.find((t) => t.tool?.tool === AgentTool.BROWSER)?.botGrantRevision).toBe("");
      expect(await failure(runBotAutomation(a.core, target, op, undefined, grant))).toContain("Update both computers");
      expect(operations(legacy)).toHaveLength(0);
    } finally {
      await legacy.core.computers?.close();
      await legacy.close();
    }
  }, 20_000);
});
