import { timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentTool, Provider, type bots } from "@canopy/contracts";
import { objectsOf, parseJson, parseObject, type JsonObject } from "@canopy/domain/json";
import { BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, type ScriptedTestGateway, type ScriptedWorker } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const phone = { id: "TESTPHONE01", platform: "android", name: "Test phone", kind: "device", booted: true };
const hidden = { ...phone, id: "TESTPHONE02", name: "Private phone" };
const emulator = { ...phone, id: "emulator-5554", name: "Test emulator", kind: "emulator" };
const stopped = { ...emulator, id: "emulator-5556", booted: false };
const deviceRef = "@e1~s4";
const devices = [phone, hidden, emulator, stopped];
const png = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAC0lEQVR4nGNgAAMAAAcAAbKGrPQAAAAASUVORK5CYII=";
const prompt = "Check the search box on Studio.";
const selector = ({ id, platform }: typeof phone) => ({ device_id: id, platform });
const app = "org.example.search";
const open = { operation: "open", target: "https://example.test/search" };

type Source = { botId: string; threadId: string; turnId: string };

type Kind = "browser" | "device";

describe("private bot Browser and Device without Threads", () => {
  let gw: ScriptedTestGateway;
  let studio: ScriptedWorker;
  let workerId: string;

  const commands = () => studio.commands.flatMap((c) => (c.case === "runAgentTool" ? [c.value] : []));

  const share = (noProject: boolean) =>
    gw.api.setAgentToolEnabled({
      workerId,
      tool: AgentTool.DEVICE,
      deviceSharing: { noProject, physicalDeviceIds: [phone.id] },
    });

  beforeAll(async () => {
    const capabilities = [
      "agent_tools_v1",
      "bot_harness_v1",
      "bot_web_v1",
      "bot_workspace_v1",
      BOT_AUTOMATION_CAPABILITY,
    ];

    gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities } } });
    const target = await gw.addWorker("Studio");
    workerId = target.workerId;
    studio = await gw.connect(workerId, target.credential, "linux", {
      hello: { scratchRoot: "", capabilities: ["agent_tools_v1", BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY] },
    });
    studio.handlers.set("remoteDevice", (_command, respond) => {
      respond(true, { remoteDevice: { inventory: { checkedAt: timestampNow(), devices } } });
    });
    studio.handlers.set("runAgentTool", (command, respond) => {
      if (!("operation" in command && "tool" in command)) throw new Error("Missing automation operation");
      const { operation } = command;

      if (operation === "screenshot")
        return respond(true, { agentTool: { operation, mimeType: "image/png", data: Buffer.from(png, "base64") } });

      const text =
        operation === "snapshot"
          ? command.tool === AgentTool.DEVICE
            ? JSON.stringify({ data: { nodes: [{ ref: "e1", label: "Search" }], refsGeneration: 4 } })
            : "Search @e1"
          : "Done";

      respond(true, { agentTool: { operation, text } });
    });
    const ready = { installed: true, ready: true, screenshot: true };
    const browser = { ...ready, tool: AgentTool.BROWSER, version: "0.43.0" };
    gw.worker.link.send({ case: "agentToolsReport", value: { tools: [browser] } });
    studio.link.send({
      case: "agentToolsReport",
      value: {
        tools: [
          browser,
          {
            ...ready,
            tool: AgentTool.DEVICE,
            version: "0.21.37",
            deviceInventory: { checkedAt: timestampNow(), devices },
          },
        ],
      },
    });

    const connected = await eventually(
      async () => (await gw.api.getOverview({})).workers.find((w) => w.id === workerId),
      (w) =>
        !!w?.appliedVersion && w.agentTools.some((t) => t.tool?.deviceInventory?.devices.length === devices.length),
    );

    expect(
      connected?.agentTools.find((t) => t.tool?.tool === AgentTool.DEVICE)?.tool?.deviceInventory?.devices,
    ).toHaveLength(devices.length);

    for (const tool of [AgentTool.BROWSER, AgentTool.DEVICE])
      await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.BROWSER, enabled: true });
    await share(true);
    await gw.api.updateUserSettings({
      expectedVersion: (await gw.api.getSettings({})).user!.version,
      modules: { enabled: ["bots"] },
    });
    gw.worker.holdTurns = true;
    gw.core.bots.start();
  }, 20_000);

  afterAll(async () => {
    await gw?.close();
  });

  async function createBot(name: string, webAccess = true) {
    const { bot } = await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name,
        shape: "round",
        color: "#238659",
        workerId: gw.workerId,
        provider: Provider.CODEX,
        providerInstance: "native",
        model: "gpt-6.1-sol",
        webAccess,
        approvalPolicy: "full_access",
        threadPermission: "ask",
      },
    });

    await gw.api.updateBot({
      botId: bot!.id,
      configuration: bot!.configuration,
      projectScope: { allProjects: false, projectIds: [] },
    });

    return bot!.id;
  }

  async function begin(botId: string, index = 0) {
    await gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text: prompt });
    const { turnId } = await waitForTurn(gw, botId, index);

    return { botId, threadId: botId, turnId };
  }

  async function chat(botId: string, ready: (view: bots.BotConversation) => boolean = () => true) {
    const controller = new AbortController();

    try {
      for await (const view of gw.api.watchBotConversation({ botId }, { signal: controller.signal, timeoutMs: 5000 }))
        if (ready(view)) return view;
      throw new Error("Missing conversation");
    } finally {
      controller.abort();
    }
  }

  function use(source: Source, kind: Kind, args: JsonObject, callId = crypto.randomUUID()) {
    return gw.worker.callTool({ ...source, callId, tool: `use_${kind}`, args: { worker_id: workerId, ...args } });
  }

  async function decide(
    source: Source,
    kind: Kind,
    decision: "remember" | "once" | "deny",
    device?: string,
    worker = studio,
  ) {
    const { botId, turnId } = source;
    const local = worker === gw.worker;
    const pending = (a: bots.BotApproval) => a.turnId === turnId && a.status === "pending";
    const view = await chat(botId, (state) => state.approvals.some(pending));
    const card = view.approvals.find(pending)!;
    expect(card).toMatchObject({
      kind: "approval",
      threadId: "",
      ruleOptions: [{ kind, targetId: local ? gw.workerId : workerId }],
    });
    expect(card.fields).toMatchObject([
      { label: "Computer", value: local ? "laptop" : "Studio" },
      ...(device ? [{ label: "Device", value: expect.stringContaining(device) }] : []),
      { label: "Task", value: prompt },
      { label: "Access", value: expect.stringMatching(/\S/) },
    ]);

    if (decision !== "deny") expect(view.previewTurns).toEqual([]);
    expect(worker.commands.some((c) => c.case === "runAgentTool" && c.value.session === `${kind}-${card.id}`)).toBe(
      false,
    );

    const option = card.ruleOptions[0]!;
    expect(option.toolName).toBeTruthy();
    await gw.api.answerBotApproval({
      approvalId: card.id,
      approve: decision !== "deny",
      botApprovalsOnly: true,
      ruleOptionId: decision === "remember" ? option.id : "",
    });

    return card;
  }

  async function finish({ botId, turnId }: Source) {
    gw.worker.finish(botId, turnId);
    expect((await chat(botId, (view) => !view.working)).previewTurns).toEqual([]);
  }

  async function released(session: string) {
    const end = await eventually(
      async () => commands().find((c) => c.operation === "release" && c.session === session),
      Boolean,
    );

    expect(end).toBeDefined();
    expect(commands().some((c) => c.operation === "close" && c.session === session)).toBe(false);
  }

  async function list(source: Source) {
    const result = await gw.worker.callTool({ ...source, tool: "list_workers", args: {} });
    expect(result.isError, result.content).toBe(false);
    const worker = objectsOf(parseJson(result.resultJson)).find((w) => w["id"] === workerId);

    if (!worker) throw new Error("Missing Studio");

    return worker;
  }

  test("only running, shared devices are exposed and disabling web access blocks Browser", async () => {
    const source = await begin(await createBot("Inventory", false));
    const before = commands().length;

    try {
      const worker = await list(source);
      expect(worker).toMatchObject({ direct_tools: { browser: "web_access_disabled", device: "ready" } });
      const visible = objectsOf(worker["devices"]);
      expect(visible).toHaveLength(2);

      for (const device of [phone, emulator])
        expect(visible).toContainEqual({ ...selector(device), name: device.name, kind: device.kind, busy: false });
      expect(JSON.stringify(worker)).not.toContain(hidden.id);
      const disabled = await use(source, "browser", open);
      expect(disabled.isError).toBe(true);
      expect(disabled.content).toContain("unavailable");
      const privateDevice = await use(source, "device", { ...selector(hidden), operation: "snapshot" });
      expect(privateDevice.isError).toBe(true);
      expect(privateDevice.content).toContain("device is unavailable");

      await share(false);
      expect(await list(source)).toMatchObject({ direct_tools: { device: "device_sharing_required" }, devices: [] });
      const unshared = await use(source, "device", { ...selector(phone), operation: "snapshot" });
      expect(unshared.isError).toBe(true);
      expect(unshared.content).toContain("device sharing required");
      expect((await chat(source.botId)).approvals).toEqual([]);
      expect(commands()).toHaveLength(before);
    } finally {
      await share(true);
      await finish(source);
    }
  }, 15_000);

  test("Browser refuses unsafe targets and releases one-time access on Stop reply", async () => {
    const botId = await createBot("Browser stop");
    const first = await begin(botId);
    const before = commands().length;
    let card: bots.BotApproval;

    try {
      for (const target of ["file:///example", "https://user@example.test/"]) {
        const refused = await use(first, "browser", { operation: "open", target });
        expect(refused.isError).toBe(true);
        expect(refused.content).toContain("HTTP");
      }

      expect((await chat(botId)).approvals).toEqual([]);
      const opening = use(first, "browser", open);
      card = await decide(first, "browser", "once");
      expect((await opening).isError).toBe(false);
      expect(commands()).toHaveLength(before + 1);
    } finally {
      await gw.api.interruptBot({ botId, expectedTurnId: first.turnId });
    }

    expect((await chat(botId, (view) => !view.working)).previewTurns).toEqual([]);
    await released(`browser-${card.id}`);
    const later = await begin(botId, 1);
    const count = commands().length;

    try {
      const opening = use(later, "browser", open);
      await decide(later, "browser", "deny");
      expect(parseObject((await opening).resultJson)).toMatchObject({ status: "discarded" });
      expect(commands()).toHaveLength(count);
    } finally {
      await finish(later);
    }
  }, 15_000);

  async function checkInput(source: Source, kind: Kind, args: JsonObject) {
    const callId = crypto.randomUUID();
    const value = "Synthetic search text";
    const target = kind === "device" ? deviceRef : "@e1";
    const fill = { ...args, operation: "fill", target, value };
    const result = await use(source, kind, fill, callId);
    expect(result.isError, result.content).toBe(false);
    expect(commands().at(-1)).toMatchObject({ operation: "fill", target, value });
    const before = commands().length;
    const replay = await use(source, kind, fill, callId);
    expect(parseObject(replay.resultJson)).toEqual({ automation: kind, operation: "fill" });
    const changed = await use(source, kind, { ...fill, value: "Changed input" }, callId);
    expect(changed.isError).toBe(true);
    expect(changed.content).not.toContain("Changed input");
    expect(commands()).toHaveLength(before);

    const rows = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ arguments: string; result: string }>`
      SELECT arguments, result FROM bot_tool_calls WHERE turn_id=${source.turnId} AND call_key=${callId}`,
      ),
    );

    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows).includes(value)).toBe(false);
    expect(parseObject(rows[0]!.result)).toEqual({ automation: kind, operation: "fill" });
    expect(parseObject(rows[0]!.arguments)).toMatchObject({
      target: { digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
      value: { digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
    });
  }

  test("resharing the same phone requires fresh bot consent", async () => {
    const botId = await createBot("Shared phone");
    const first = await begin(botId);
    const snapshot = { ...selector(phone), operation: "snapshot" };
    let approval: bots.BotApproval;

    try {
      const reading = use(first, "device", snapshot);
      approval = await decide(first, "device", "remember", phone.name);
      expect((await reading).content).toContain(deviceRef);
    } finally {
      await finish(first);
    }

    await released("device-" + approval.id);
    await share(false);
    await share(true);
    const later = await begin(botId, 1);
    const before = commands().length;

    try {
      const reading = use(later, "device", snapshot);
      const card = await decide(later, "device", "deny", phone.name);
      expect(card.ruleOptions[0]!.toolName).not.toBe(approval.ruleOptions[0]!.toolName);
      expect(parseObject((await reading).resultJson)).toMatchObject({ status: "discarded" });
      expect(commands()).toHaveLength(before);
    } finally {
      await finish(later);
    }
  }, 15_000);

  async function checkOtherComputer(source: Source) {
    const attempt = use(source, "browser", { ...open, worker_id: gw.workerId });
    await decide(source, "browser", "deny", undefined, gw.worker);
    expect(parseObject((await attempt).resultJson)).toMatchObject({ status: "discarded" });
    expect(gw.worker.commands.some((c) => c.case === "runAgentTool")).toBe(false);
  }

  async function revokeDuringRead(source: Source, kind: Kind, args: JsonObject, ruleId: string) {
    const previous = studio.handlers.get("runAgentTool")!;
    let deliver: (() => void) | undefined;
    const text = "Synthetic screen content after revoke";
    studio.handlers.set("runAgentTool", (_command, respond) => {
      deliver = () => respond(true, { agentTool: { operation: "snapshot", text } });
    });
    const read = use(source, kind, { ...args, operation: "snapshot" });

    try {
      expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
      await gw.api.deleteBotApprovalRule({ botId: source.botId, ruleId });
    } finally {
      studio.handlers.set("runAgentTool", previous);
      deliver?.();
    }

    const result = await read;
    expect(result.isError).toBe(true);
    expect(result.content).toContain("needs approval");
    expect(JSON.stringify(result).includes(text)).toBe(false);
  }

  test.each(["browser", "device"] as const)(
    "%s sessions require consent, keep input private and release without creating a thread",
    async (kind) => {
      const botId = await createBot(kind);
      const first = await begin(botId);
      const tool = kind === "browser" ? AgentTool.BROWSER : AgentTool.DEVICE;
      const args: JsonObject = kind === "device" ? selector(phone) : {};
      const initial = kind === "browser" ? open : { ...args, operation: "open", app };
      const before = commands().length;
      let session: string;

      try {
        expect(await list(first)).toMatchObject({
          agent_tools: { browser: "ready", device: "ready" },
          direct_tools: { browser: "ready", device: "ready" },
          thread_tools: { browser: "threads_unavailable", device: "threads_unavailable" },
        });
        const opening = use(first, kind, initial);
        const card = await decide(first, kind, "remember", kind === "device" ? phone.name : undefined);
        session = `${kind}-${card.id}`;
        const opened = await opening;
        expect(opened.isError, opened.content).toBe(false);
        expect(commands().slice(before)).toMatchObject([
          {
            tool,
            session,
            operation: "open",
            ...(kind === "browser" ? { target: open.target } : { app, deviceId: phone.id, platform: phone.platform }),
          },
        ]);
        expect((await chat(botId)).previewTurns).toMatchObject([
          {
            turnId: first.turnId,
            threadId: "",
            desktopComputer: "Studio",
            desktopWorkerId: workerId,
            desktopApp: kind === "browser" ? "Browser" : phone.name,
            directTool: kind,
          },
        ]);
        const snap = await use(first, kind, { ...args, operation: "snapshot" });
        expect(snap.content).toContain(kind === "device" ? deviceRef : "@e1");
        await checkInput(first, kind, args);
        const imageId = crypto.randomUUID();
        const screenshot = { ...args, operation: "screenshot" };
        const image = await use(first, kind, screenshot, imageId);
        expect(parseObject(image.resultJson)["content"]).toContainEqual({
          type: "image",
          mimeType: "image/png",
          data: png,
        });
        expect(image.content.includes(png)).toBe(false);
        const replay = await use(first, kind, screenshot, imageId);
        expect(parseObject(replay.resultJson)).toEqual({ automation: kind, operation: "screenshot" });
        expect(
          commands()
            .slice(before)
            .map((c) => c.session),
        ).toEqual([session, session, session, session]);
        expect((await chat(botId)).approvals).toHaveLength(1);
        expect(studio.created).toEqual([]);
        expect(gw.worker.created).toEqual([]);
      } finally {
        await finish(first);
      }

      await released(session);
      const { rules } = await gw.api.listBotApprovalRules({ botId });
      expect(rules).toMatchObject([{ kind, targetId: workerId }]);
      const active = await begin(botId, 1);
      let activeSession: string;

      try {
        const started = await use(active, kind, initial);
        expect(started.isError, started.content).toBe(false);
        const auto = (await chat(botId)).approvals.find((a) => a.turnId === active.turnId);
        expect(auto?.allowedByRule?.id).toBe(rules[0]!.id);
        activeSession = `${kind}-${auto!.id}`;
        expect(commands().at(-1)?.session).toBe(activeSession);

        if (kind === "browser") await checkOtherComputer(active);
        const count = commands().length;
        const other = kind === "browser" ? phone : emulator;
        const otherArgs = { ...selector(other), operation: "snapshot" };
        const attempt = use(active, "device", otherArgs);
        const declined = await decide(active, "device", "deny", other.name);
        expect(declined.ruleOptions[0]!.toolName).not.toBe(rules[0]!.toolName);
        expect(parseObject((await attempt).resultJson)).toMatchObject({ status: "discarded" });
        const retry = await use(active, "device", otherArgs);
        expect(retry.isError).toBe(true);
        expect(retry.content).toContain("not granted for this reply");
        expect(commands()).toHaveLength(count);
        await revokeDuringRead(active, kind, args, rules[0]!.id);
        const afterRevoke = commands().length;
        expect((await chat(botId)).previewTurns).toEqual([]);
        const blocked = await use(active, kind, { ...args, operation: "snapshot" });
        expect(blocked.isError).toBe(true);
        expect(blocked.content).toContain("needs approval");
        expect(commands()).toHaveLength(afterRevoke);
      } finally {
        await finish(active);
      }

      await released(activeSession);
    },
    25_000,
  );
});
