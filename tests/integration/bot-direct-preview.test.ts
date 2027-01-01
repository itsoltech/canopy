import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentTool, Provider, type ui } from "@canopy/contracts";
import { BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import type { CommandHandler } from "./support/scripted-worker.ts";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAC0lEQVR4nGNgAAMAAAcAAbKGrPQAAAAASUVORK5CYII=",
  "base64",
);

const screenshot = { operation: "screenshot", mimeType: "image/png", data: png };
const app = "Test Editor";
const windowId = "w-151";
const target = "@s123:e2";
const tool = AgentTool.DESKTOP;

const simulator = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "Test simulator",
  platform: "ios",
  kind: "simulator",
  booted: true,
};

const second = { ...simulator, id: "11111111-2222-3333-4444-666666666666" };
const device = { platform: simulator.platform, device_id: simulator.id };

type Request = MessageInitShape<typeof ui.WatchAgentPreviewRequestSchema>;

describe("private bot previews without Threads", () => {
  let gw: ScriptedTestGateway;

  const shots = () =>
    gw.worker.commands.flatMap((c) =>
      c.case === "runAgentTool" && c.value.operation === "screenshot" ? [c.value] : [],
    );

  const read = (botId: string) => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

  const stream = (request: Request, signal?: AbortSignal) =>
    gw.api.watchAgentPreview(request, { timeoutMs: 5000, ...(signal && { signal }) })[Symbol.asyncIterator]();

  const rejected = (request: Request) =>
    stream(request)
      .next()
      .then(
        () => undefined,
        (cause: unknown) => ConnectError.from(cause).code,
      );

  beforeAll(async () => {
    const capabilities = [
      "agent_tools_v1",
      "bot_harness_v1",
      "bot_web_v1",
      "bot_workspace_v1",
      BOT_AUTOMATION_CAPABILITY,
      REMOTE_DEVICE_CAPABILITY,
    ];

    gw = await startScriptedSqliteTestGateway({ worker: { hello: { host: { os: "darwin" }, capabilities } } });
    const { user } = await gw.api.getSettings({});
    await gw.api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled: ["bots"] } });
    gw.worker.link.send({
      case: "agentToolsReport",
      value: {
        tools: [
          { tool, installed: true, ready: true, screenshot: true, version: "1.3.1" },
          { tool: AgentTool.BROWSER, installed: true, ready: true, screenshot: true, version: "0.43.0" },
          {
            tool: AgentTool.DEVICE,
            installed: true,
            ready: true,
            screenshot: true,
            version: "0.21.37",
            deviceInventory: { devices: [simulator, second], checkedAt: timestampNow() },
          },
        ],
      },
    });

    const worker = await eventually(
      async () => (await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId),
      (w) => w?.agentTools.length === 3,
    );

    expect(worker?.agentTools).toHaveLength(3);

    for (const agent of [AgentTool.BROWSER, AgentTool.DEVICE])
      await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: agent, enabled: true });
    await gw.api.setAgentToolEnabled({
      workerId: gw.workerId,
      tool: AgentTool.DEVICE,
      deviceSharing: { noProject: true },
    });
    gw.worker.holdTurns = true;
    gw.core.bots.start();
  }, 15_000);

  afterAll(async () => {
    await gw?.close();
  });

  async function start(name: string, webAccess = false) {
    const { bot } = await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name,
        shape: "round",
        color: "#238659",
        provider: Provider.CODEX,
        providerInstance: "native",
        workerId: gw.workerId,
        model: "gpt-6.1-sol",
        webAccess,
        approvalPolicy: "full_access",
      },
    });

    const botId = bot!.id;
    await gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text: "Check the app." });
    const { turnId } = await waitForTurn(gw, botId);

    const call = (kind: string, operation: string, input: Record<string, string>) =>
      gw.worker.callTool({
        botId,
        threadId: botId,
        turnId,
        tool: `use_${kind}`,
        args: { worker_id: gw.workerId, operation, ...input },
      });

    gw.worker.handlers.set("runAgentTool", (command, respond) => {
      if (!("operation" in command)) throw new Error("Missing automation operation");
      respond(true, {
        agentTool: command.operation === "screenshot" ? screenshot : { operation: command.operation, text: target },
      });
    });

    async function approve(kind: string, operation: string, input: Record<string, string>, remember = false) {
      const action = call(kind, operation, input);

      const card = await eventually(
        async () => (await read(botId)).approvals.find((a) => a.turnId === turnId && a.status === "pending"),
        Boolean,
      );

      if (!card) throw new Error(`Missing ${kind} consent`);
      expect(card.ruleOptions[0]).toMatchObject({ kind, targetId: gw.workerId });
      await gw.api.answerBotApproval({
        approvalId: card.id,
        approve: true,
        ...(remember && { ruleOptionId: card.ruleOptions[0]!.id }),
      });
      const result = await action;
      expect(result.isError, result.content).toBe(false);

      return card.id;
    }

    return { request: { botId, botTurnId: turnId }, call, approve };
  }

  async function begin(name: string) {
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: true });
    const { request, call, approve } = await start(name);
    await approve("desktop", "snapshot", { app, window_id: windowId });

    return { request, use: (operation: string, input: Record<string, string>) => call("desktop", operation, input) };
  }

  test("only the bot's last app and window can be watched, even after a ref action", async () => {
    const { request, use } = await begin("Editor");
    const { botId, botTurnId } = request;
    const before = shots().length;
    const abort = new AbortController();

    try {
      expect((await use("click", { target })).isError).toBe(false);
      expect((await read(botId)).previewTurns).toMatchObject([
        { threadId: "", turnId: botTurnId, desktopWorkerId: gw.workerId, desktopApp: app },
      ]);
      expect(await rejected({ ...request, botTurnId: crypto.randomUUID() })).toBe(Code.PermissionDenied);
      expect(await rejected({ ...request, botId: crypto.randomUUID() })).toBe(Code.PermissionDenied);
      expect(await rejected({ ...request, clientAck: true })).toBe(Code.InvalidArgument);
      expect(await rejected({ ...request, threadId: botId })).toBe(Code.InvalidArgument);
      expect(await rejected({ ...request, scope: { tool, app: "Other" } })).toBe(Code.InvalidArgument);
      expect(shots()).toHaveLength(before);

      const frames = stream({ ...request, maxFps: 1 }, abort.signal);
      const first = await frames.next();
      expect(first.value).toMatchObject({
        state: "frame",
        mode: "screenshots",
        frameId: 1n,
        width: 2,
        height: 1,
        mimeType: "image/png",
        targetId: "",
        followingAgent: false,
        agentObservation: false,
      });
      expect(Buffer.from(first.value.data)).toEqual(png);
      expect(first.value.previewId).toBeTruthy();
      expect((await frames.next()).value).toMatchObject({ previewId: first.value.previewId, frameId: 2n });

      const expected = {
        tool,
        session: `bot-${botTurnId}`,
        operation: "screenshot",
        app,
        windowId,
        target: "",
        value: "",
      };

      expect(shots().slice(before)).toMatchObject([expected, expected]);

      expect((await use("close", { app })).isError).toBe(false);
      expect((await read(botId)).previewTurns).toMatchObject([{ turnId: botTurnId, desktopApp: "" }]);
      expect((await frames.next()).done).toBe(true);
      expect(await rejected(request)).toBe(Code.PermissionDenied);
      expect(shots()).toHaveLength(before + 2);
    } finally {
      abort.abort();
      gw.worker.finish(botId, botTurnId);
    }
  }, 15_000);

  async function holdFirstShot(request: Request, signal: AbortSignal) {
    const pending = Promise.withResolvers<Parameters<CommandHandler>[1]>();
    const handler = gw.worker.handlers.get("runAgentTool")!;
    gw.worker.handlers.set("runAgentTool", (command, respond) => {
      if (!("operation" in command) || command.operation !== "screenshot") return handler(command, respond);
      gw.worker.handlers.set("runAgentTool", handler);
      pending.resolve(respond);
    });

    const frame = stream(request, signal).next();

    const respond = await Promise.race([
      pending.promise,
      frame.then(() => {
        throw new Error("Preview ended before the screenshot reached the worker");
      }),
    ]);

    return { frame, respond };
  }

  test("switching from Browser to Device drops a pending browser frame and binds the next stream to the device", async () => {
    const { request, call, approve } = await start("Browser", true);
    const { botId, botTurnId } = request;
    const abort = new AbortController();

    try {
      const browser = await approve("browser", "open", { target: "https://example.org/" });
      const source = { threadId: "", turnId: botTurnId, desktopWorkerId: gw.workerId, desktopComputer: "laptop" };
      expect((await read(botId)).previewTurns).toMatchObject([
        { ...source, directTool: "browser", desktopApp: "Browser" },
      ]);
      const { frame, respond } = await holdFirstShot(request, abort.signal);
      expect(shots().at(-1)).toMatchObject({
        tool: AgentTool.BROWSER,
        session: `browser-${browser}`,
        app: "",
        target: "",
        platform: "",
        deviceId: "",
      });

      const deviceCard = await approve("device", "snapshot", device);
      respond(true, { agentTool: screenshot });
      expect((await frame).done).toBe(true);
      expect((await read(botId)).previewTurns).toMatchObject([
        { ...source, directTool: "device", desktopApp: expect.stringContaining(simulator.name) },
      ]);

      const frames = stream(request, abort.signal);
      expect((await frames.next()).value).toMatchObject({ state: "frame", mode: "screenshots", mimeType: "image/png" });
      expect(shots().at(-1)).toMatchObject({
        tool: AgentTool.DEVICE,
        session: `device-${deviceCard}`,
        app: "",
        platform: simulator.platform,
        deviceId: simulator.id,
      });
      expect((await call("device", "close", { ...device, app: "org.example.app" })).isError).toBe(false);
      expect((await frames.next()).done).toBe(true);
      expect((await read(botId)).previewTurns).toMatchObject([{ ...source, directTool: "device", desktopApp: "" }]);
      expect(await rejected(request)).toBe(Code.PermissionDenied);
    } finally {
      abort.abort();
      gw.worker.finish(botId, botTurnId);
    }
  }, 15_000);

  test("switching away and back between identically named devices still ends the original stream", async () => {
    const { request, call, approve } = await start("Devices");
    const abort = new AbortController();

    try {
      const original = await approve("device", "snapshot", device);
      const { frame, respond } = await holdFirstShot(request, abort.signal);
      await approve("device", "snapshot", { platform: second.platform, device_id: second.id });
      expect((await call("device", "snapshot", device)).isError).toBe(false);
      respond(true, { agentTool: screenshot });
      expect((await frame).done).toBe(true);
      expect((await stream(request, abort.signal).next()).value).toMatchObject({ state: "frame" });
      expect(shots().at(-1)).toMatchObject({ session: `device-${original}`, deviceId: simulator.id });
    } finally {
      abort.abort();
      gw.worker.finish(request.botId, request.botTurnId);
    }
  }, 15_000);

  test("closing Browser disables screenshots without falling back to an earlier Desktop app", async () => {
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: true });
    const { request, call, approve } = await start("Web", true);
    const abort = new AbortController();
    const before = shots().length;

    try {
      await approve("desktop", "snapshot", { app, window_id: windowId });
      const cardId = await approve("browser", "open", { target: "https://example.org/" });
      const frames = stream(request, abort.signal);
      const first = await frames.next();
      expect(first.value).toMatchObject({ state: "frame", mimeType: "image/png" });
      expect(Buffer.from(first.value.data)).toEqual(png);
      expect(shots().slice(before)).toMatchObject([{ tool: AgentTool.BROWSER, session: `browser-${cardId}` }]);
      expect((await call("browser", "close", {})).isError).toBe(false);
      expect((await frames.next()).done).toBe(true);
      expect((await read(request.botId)).previewTurns).toMatchObject([{ directTool: "browser", desktopApp: "" }]);
      expect(await rejected(request)).toBe(Code.PermissionDenied);
      expect(shots()).toHaveLength(before + 1);
    } finally {
      abort.abort();
      gw.worker.finish(request.botId, request.botTurnId);
    }
  }, 15_000);

  test("revoking a remembered Browser rule discards the frame even while the worker grant stays enabled", async () => {
    const { request, approve } = await start("Remember", true);
    const { botId } = request;
    const target = "https://example.org/";
    await approve("browser", "open", { target }, true);
    gw.worker.finish(botId, request.botTurnId);
    expect(
      (
        await eventually(
          () => read(botId),
          (view) => !view.working,
        )
      ).working,
    ).toBe(false);
    const { rules } = await gw.api.listBotApprovalRules({ botId });
    const ruleId = rules[0]!.id;
    await gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text: "Check again." });
    const { turnId } = await waitForTurn(gw, botId, 1);
    const abort = new AbortController();

    try {
      const result = await gw.worker.callTool({
        botId,
        threadId: botId,
        turnId,
        tool: "use_browser",
        args: { worker_id: gw.workerId, operation: "open", target },
      });

      expect(result.isError, result.content).toBe(false);
      expect((await read(botId)).approvals.find((card) => card.turnId === turnId)?.allowedByRule?.id).toBe(ruleId);
      const active = { botId, botTurnId: turnId };
      const { frame, respond } = await holdFirstShot(active, abort.signal);
      await gw.api.deleteBotApprovalRule({ botId, ruleId });
      respond(true, { agentTool: screenshot });
      expect((await frame).done).toBe(true);
      expect((await read(botId)).previewTurns).toEqual([]);
      expect(await rejected(active)).toBe(Code.PermissionDenied);
    } finally {
      abort.abort();
      gw.worker.finish(botId, turnId);
    }
  }, 15_000);

  test("a window change drops the pending screenshot before following the new window in the same app", async () => {
    const { request, use } = await begin("Windows");
    const abort = new AbortController();
    const before = shots().length;

    try {
      const { frame, respond } = await holdFirstShot(request, abort.signal);
      expect((await use("snapshot", { app, window_id: "w-202" })).isError).toBe(false);
      respond(true, { agentTool: screenshot });
      expect((await frame).value).toMatchObject({ state: "frame", frameId: 1n });
      expect(shots().slice(before)).toMatchObject([
        { app, windowId },
        { app, windowId: "w-202" },
      ]);
    } finally {
      abort.abort();
      gw.worker.finish(request.botId, request.botTurnId);
    }
  }, 15_000);

  test("revoking Desktop discards a pending frame and removes the preview from the live chat", async () => {
    const { request } = await begin("Private");
    const abort = new AbortController();

    try {
      const { frame, respond } = await holdFirstShot(request, abort.signal);
      await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: false });
      respond(true, { agentTool: screenshot });
      expect((await frame).done).toBe(true);
      const chat = await read(request.botId);
      expect(chat.working).toBe(true);
      expect(chat.previewTurns).toEqual([]);
      expect(await rejected(request)).toBe(Code.PermissionDenied);
    } finally {
      abort.abort();
      gw.worker.finish(request.botId, request.botTurnId);
    }
  }, 15_000);
});
