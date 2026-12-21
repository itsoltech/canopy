import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AgentTool, InteractionKind, PermissionMode, Provider, type bots } from "@canopy/contracts";
import { parseObject, str } from "@canopy/domain/json";
import { DESKTOP_LOCKED_USE_CAPABILITY, LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const mac = {
  os: "darwin",
  name: "desktop_background",
  input: { action: "snapshot", locked: false, window_id: "w-151", app: "Test Editor" },
  allowed: "desktop-background-approved-v1",
};

const windows = {
  os: "win32",
  name: "desktop_request_elevated_input",
  input: { window_id: "w-151", app: "TestEditor.exe", pid: 151, created: "133760088124123456" },
  allowed: "desktop-elevation-approved-v1",
};

type Scope = { threadId: string; turnId: string };

async function botChat(gw: ScriptedTestGateway, botId: string, ready?: (chat: bots.BotConversation) => boolean) {
  const controller = new AbortController();

  try {
    for await (const chat of gw.api.watchBotConversation({ botId }, { signal: controller.signal, timeoutMs: 5000 })) {
      if (!ready || ready(chat))
        return { cards: chat.approvals.filter((card) => card.status === "pending"), previewTurns: chat.previewTurns };
    }

    throw new Error("Missing bot conversation");
  } finally {
    controller.abort();
  }
}

describe.each([mac, windows])("desktop permission in bot chat on $os", ({ os, name, input, allowed }) => {
  const capabilities = [
    "agent_tools_v1",
    "bot_harness_v1",
    "bot_web_v1",
    "bot_workspace_v1",
    LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  ];

  if (os === "darwin") capabilities.push(DESKTOP_LOCKED_USE_CAPABILITY);

  const target = "@s123:e2";
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  let gw: ScriptedTestGateway;
  let workspaceId: string;
  let projectId: string;

  beforeAll(async () => {
    const paths = os === "win32" ? { scratchRoot: "C:\\worker-data\\scratch", homeDirectory: "C:\\Users\\test" } : {};
    gw = await startScriptedSqliteTestGateway({ worker: { hello: { host: { os }, capabilities, ...paths } } });
    projectId = (await gw.api.createProject({ name: "Desktop" })).project!.id;
    const rootPath = os === "win32" ? "C:\\repo" : "/repo";
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;
    gw.worker.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool: AgentTool.DESKTOP, installed: true, ready: true, screenshot: true, version: "1.3.1" }] },
    });

    const worker = await eventually(
      async () => (await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId),
      (w) => !!w?.agentTools[0]?.tool?.screenshot,
    );

    expect(worker?.agentTools[0]?.tool?.screenshot).toBe(true);
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled: true });
    gw.core.bots.start();
    gw.worker.holdTurns = true;
    gw.worker.handlers.set("runAgentTool", (command, respond) => {
      if (!("operation" in command)) throw new Error("Missing Desktop operation");
      const { operation } = command;

      if (operation === "screenshot")
        return respond(true, { agentTool: { operation, mimeType: "image/png", data: Buffer.from(png, "base64") } });
      const text = operation === "snapshot" ? `Search field ${target}` : "Filled";
      respond(true, { agentTool: { operation, text } });
    });
  }, 20_000);

  afterAll(async () => {
    await gw?.close();
  });

  const pending = (threadId: string) =>
    gw.runtime.runPromise(GatewayStore.use((store) => store.pendingInteractions(threadId)));

  async function running(threadId: string) {
    const turn = await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((store) => store.runningTurn(threadId))),
      (row) => !!row && gw.worker.started.has(row.id),
    );

    if (!turn) throw new Error("Missing running desktop turn");
    expect(gw.worker.turnModes.get(turn.id)?.turn).toBe(PermissionMode.ASK);

    return { threadId, turnId: turn.id };
  }

  async function createBot(name: string, limited = true) {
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
        webAccess: false,
        files: false,
        approvalPolicy: "full_access",
        threadPermission: "ask",
      },
    });

    const botId = bot!.id;

    if (limited)
      await gw.api.updateBot({
        botId,
        configuration: bot!.configuration,
        projectScope: { allProjects: false, projectIds: [] },
      });

    return botId;
  }

  const prompt = "Inspect the editor";

  async function begin(botId: string, index = 0) {
    await gw.api.sendBotMessage({ botId, text: prompt, clientRequestId: crypto.randomUUID() });
    const { turnId } = await waitForTurn(gw, botId, index);

    return { botId, threadId: botId, turnId };
  }

  async function delegate() {
    const source = await begin(await createBot("Desktop coordinator", false));
    const { botId } = source;

    const start = gw.worker.callTool({
      ...source,
      tool: "start_thread",
      args: {
        project_id: projectId,
        workspace_id: workspaceId,
        required_agent_tool: "desktop",
        worker_id: gw.workerId,
        provider: "codex",
        provider_instance: "native",
        prompt,
      },
    });

    const card = await computerCard(source);
    await gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    const started = await start;
    expect(started.isError, started.content).toBe(false);
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);
    const receipt = parseObject(started.resultJson);
    const scope = await running(str(receipt["thread_id"]));
    expect(scope.turnId).toBe(str(receipt["turn_id"]));
    expect((await botChat(gw, botId)).previewTurns).toMatchObject([scope]);

    return { source, scope };
  }

  // The actual authorization call waits on the worker link until the owner decides.
  async function request(scope: Scope, decide: (id: string) => Promise<void>) {
    const call = gw.worker.callTool({
      ...scope,
      tool: "authorize_local_automation",
      args: { tool: AgentTool.DESKTOP, name, arguments: JSON.stringify(input) },
      expiresAt: new Date(Date.now() + 15_000),
    });

    try {
      const requests = await eventually(
        () => pending(scope.threadId),
        (rows) => rows.length > 0,
      );

      expect(requests).toHaveLength(1);
      const permission = requests[0]!;
      expect(permission).toMatchObject({
        ...scope,
        status: "pending",
        kind: InteractionKind.PERMISSION,
        routedTo: "human",
        toolName: `agent-desktop · ${name}`,
      });
      expect(parseObject(permission.requestJson)).toMatchObject({ input });
      await decide(permission.requestId);
      expect(await pending(scope.threadId)).toHaveLength(0);

      return await call;
    } catch (error) {
      for (const row of await pending(scope.threadId)) {
        await gw.api.answerInteraction({ requestId: row.requestId, allow: false });
      }

      await call;
      throw error;
    }
  }

  async function rejectBotAnswer(source: Scope & { botId: string }, scope: Scope, requestId: string) {
    const result = await gw.worker.callTool({
      ...source,
      tool: "answer_interaction",
      args: { thread_id: scope.threadId, request_id: requestId, allow: true },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toContain("Only the owner");
    expect(await failure(gw.api.answerInteraction({ requestId, allow: true, botThreadAccess: true }))).toContain(
      "Only the owner",
    );
    expect(
      await failure(gw.api.answerBotApproval({ approvalId: requestId, approve: true, botApprovalsOnly: true })),
    ).toContain("Enable both Threads and Bots");
    expect((await pending(scope.threadId)).map((row) => row.requestId)).toEqual([requestId]);
  }

  test("the owner can approve once and deny the next request in the same delegated turn", async () => {
    const { source, scope } = await delegate();
    const { botId } = source;

    try {
      for (const approve of [true, false]) {
        const result = await request(scope, async (requestId) => {
          const { cards } = await botChat(gw, botId);
          expect(cards).toMatchObject([
            {
              ...scope,
              id: requestId,
              requestId,
              botId,
              kind: "approval",
              threadTurnStartedByBot: true,
              ruleOptions: [],
            },
          ]);
          expect(cards[0]!.prompt).toContain(input.app);
          expect(cards[0]!.fields[0]?.value).toContain(
            os === "darwin" ? "read the contents of a window" : "as administrator",
          );
          expect(JSON.stringify(cards[0]!.fields)).not.toContain(input.window_id);
          const listed = async () => (await gw.api.listBots({})).bots.find((b) => b.id === botId)?.pendingApproval;
          expect((await listed())?.id).toBe(requestId);

          // Run a delivery pass while the permission is pending, even on a fast owner response.
          await gw.core.bots.run((s) => s.deliver(gw.userId));

          const watches = await gw.runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) => sql`
                SELECT callback.id AS notice FROM bot_thread_watches w
                LEFT JOIN bot_turns callback ON callback.bot_id=w.bot_id
                  AND callback.client_request_id='thread-question:' || w.call_id || ':' || ${requestId}
                WHERE w.bot_id=${botId} AND w.target_turn_id=${scope.turnId} AND NOT w.delivered`,
            ),
          );

          expect(watches).toEqual([{ notice: null }]);

          if (approve) await rejectBotAnswer(source, scope, requestId);

          const { approval } = await gw.api.answerBotApproval({ approvalId: requestId, approve });
          expect(approval).toMatchObject({ requestId, status: approve ? "approved" : "discarded" });
          expect((await botChat(gw, botId)).cards).toHaveLength(0);
          expect(await listed()).toBeUndefined();

          const saved = await gw.runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) => sql`
                SELECT status,answered_by,answered_by_bot_id,response->>'desktopInputScope' AS scope
                FROM interaction_requests WHERE id=${requestId}`,
            ),
          );

          expect(saved).toEqual([
            { status: approve ? "allowed" : "declined", answered_by: gw.userId, answered_by_bot_id: null, scope: null },
          ]);
        });

        if (approve) expect(result).toMatchObject({ isError: false, content: allowed });
        else {
          expect(result.isError).toBe(true);
          expect(result.content).toContain("Automation action refused");
        }
      }
    } finally {
      gw.worker.finish(scope.threadId, scope.turnId);
      gw.worker.finish(botId, source.turnId);
    }

    const finished = await eventually(
      () => gw.api.getThread({ threadId: scope.threadId }),
      (r) => r.thread?.lastTurnStatus === "completed",
    );

    expect(finished.thread?.lastTurnStatus).toBe("completed");
    expect((await botChat(gw, botId)).previewTurns).toEqual([]);
  }, 30_000);

  async function computerCard({ botId, turnId }: Scope & { botId: string }) {
    const { cards, previewTurns } = await botChat(gw, botId, (chat) =>
      chat.approvals.some((a) => a.turnId === turnId && a.status === "pending"),
    );

    expect(previewTurns).toEqual([]);
    expect(cards).toMatchObject([
      {
        turnId,
        kind: "approval",
        ruleOptions: [{ kind: "desktop", targetId: gw.workerId }],
      },
    ]);

    return cards[0]!;
  }

  const operations = () => gw.worker.commands.flatMap((c) => (c.case === "runAgentTool" ? [c.value] : []));
  const snapshot = { operation: "snapshot", app: input.app, window_id: input.window_id };

  function direct(source: Scope & { botId: string }, args: Record<string, string>, callId = crypto.randomUUID()) {
    return gw.worker.callTool({ ...source, callId, tool: "use_desktop", args: { worker_id: gw.workerId, ...args } });
  }

  test("full access still needs consent for direct Desktop, valid only for this bot turn", async () => {
    const botId = await createBot("Computer only");
    const source = await begin(botId);
    const before = operations().length;
    const threads = (await gw.api.listThreads({})).threads.map((t) => t.id);

    try {
      const first = direct(source, snapshot);
      const card = await computerCard(source);
      expect(card.threadId).toBe("");
      expect(card.fields).toMatchObject([
        { label: "Computer", value: "laptop" },
        { label: "Task", value: prompt },
        { label: "Access", value: expect.stringContaining("control apps") },
      ]);
      expect(operations()).toHaveLength(before);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: true });
      const result = await first;
      expect(result.isError, result.content).toBe(false);
      expect(result.resultJson).toContain(target);
      expect((await botChat(gw, botId)).previewTurns).toMatchObject([
        {
          threadId: "",
          turnId: source.turnId,
          desktopComputer: "laptop",
          desktopWorkerId: gw.workerId,
          desktopApp: input.app,
        },
      ]);

      const invalid = await direct(source, { operation: "click", target, app: input.app });
      expect(invalid.isError).toBe(true);
      expect(invalid.content).toContain("Omit app and window_id");
      const fill = { operation: "fill", target, value: "Meeting" };
      const key = crypto.randomUUID();
      const next = await direct(source, fill, key);
      expect(next.isError, next.content).toBe(false);
      const replay = await direct(source, fill, key);
      expect(parseObject(replay.resultJson)).toEqual({ desktop: true, operation: "fill" });
      expect((await direct(source, { ...fill, value: "Changed" }, key)).isError).toBe(true);

      const history = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{
              arguments: string;
            }>`SELECT arguments FROM bot_tool_calls WHERE turn_id=${source.turnId} AND call_key=${key}`,
        ),
      );

      expect(history).toHaveLength(1);
      expect(JSON.stringify(history)).not.toContain(fill.value);
      const session = `bot-${source.turnId}`;
      expect(operations().slice(before)).toMatchObject([
        { tool: AgentTool.DESKTOP, session, operation: "snapshot", app: input.app, windowId: input.window_id },
        { tool: AgentTool.DESKTOP, session, ...fill, app: "", windowId: "" },
      ]);
      expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);
      expect((await gw.api.listBotDelegatedThreads({ botId })).threads).toEqual([]);
      expect((await gw.api.listThreads({})).threads.map((t) => t.id)).toEqual(threads);
    } finally {
      gw.worker.finish(botId, source.turnId);
    }

    expect((await botChat(gw, botId, (chat) => !chat.working)).previewTurns).toEqual([]);
    const later = await begin(botId, 1);

    try {
      const attempt = direct(later, snapshot);
      const card = await computerCard(later);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: false });
      expect(parseObject((await attempt).resultJson)).toMatchObject({ status: "discarded" });
      const retry = await direct(later, snapshot);
      expect(retry.isError).toBe(true);
      expect(retry.content).toContain("not granted for this reply");
      expect(operations()).toHaveLength(before + 2);
    } finally {
      gw.worker.finish(botId, later.turnId);
    }

    await botChat(gw, botId, (chat) => !chat.working);
  }, 20_000);

  if (os === "darwin")
    test("revoking a remembered rule withholds an in-flight read and stops the next direct action", async () => {
      const botId = await createBot("Remembered computer");
      const first = await begin(botId);

      try {
        const callId = crypto.randomUUID();
        const screenshot = { operation: "screenshot", app: input.app };
        const before = operations().length;
        const call = direct(first, screenshot, callId);
        const card = await computerCard(first);
        await gw.api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: card.ruleOptions[0]!.id });
        const image = await call;
        expect(image.isError, image.content).toBe(false);
        expect(parseObject(image.resultJson)["content"]).toContainEqual({
          type: "image",
          mimeType: "image/png",
          data: png,
        });
        expect(image.content).not.toContain(png);

        // A redelivered tool call gets the receipt without capturing or returning the screen again.
        const replay = await direct(first, screenshot, callId);
        expect(parseObject(replay.resultJson)).toEqual({ desktop: true, operation: "screenshot" });
        expect(operations()).toHaveLength(before + 1);
      } finally {
        gw.worker.finish(botId, first.turnId);
      }

      await botChat(gw, botId, (chat) => !chat.working);
      const { rules } = await gw.api.listBotApprovalRules({ botId });
      expect(rules).toMatchObject([{ kind: "desktop", targetId: gw.workerId }]);
      const active = await begin(botId, 1);

      try {
        expect((await direct(active, snapshot)).resultJson).toContain(target);
        await gw.api.interruptBot({ botId, expectedTurnId: first.turnId });
        expect((await botChat(gw, botId)).previewTurns).toMatchObject([{ turnId: active.turnId }]);
        const handler = gw.worker.handlers.get("runAgentTool")!;
        let deliver: (() => void) | undefined;
        gw.worker.handlers.set("runAgentTool", (_command, respond) => {
          deliver = () => respond(true, { agentTool: { operation: "snapshot", text: "Private window after revoke" } });
        });
        const reading = direct(active, snapshot);

        try {
          expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
          await gw.api.deleteBotApprovalRule({ botId, ruleId: rules[0]!.id });
        } finally {
          gw.worker.handlers.set("runAgentTool", handler);
          deliver?.();
        }

        const withheld = await reading;
        expect(withheld.isError).toBe(true);
        expect(withheld.content).toContain("needs approval");
        expect(JSON.stringify(withheld)).not.toContain("Private window after revoke");
        const before = operations().length;
        expect((await botChat(gw, botId)).previewTurns).toEqual([]);
        const attempt = await direct(active, { operation: "click", target });
        expect(attempt.isError).toBe(true);
        expect(attempt.content).toContain("needs approval");
        expect(operations()).toHaveLength(before);
      } finally {
        gw.worker.finish(botId, active.turnId);
      }

      await botChat(gw, botId, (chat) => !chat.working);
    }, 20_000);

  if (os === "darwin")
    test("a request ID from an unrelated owner thread grants no access through bot chat", async () => {
      const { thread } = await gw.api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        title: "Owner thread",
        initialMessage: "Inspect the editor",
      });

      const scope = await running(thread!.id);

      try {
        const result = await request(scope, async (requestId) => {
          expect(await failure(gw.api.answerBotApproval({ approvalId: requestId, approve: true }))).toContain(
            "no longer available in bot chat",
          );
          expect((await pending(scope.threadId)).map((r) => r.requestId)).toEqual([requestId]);
          await gw.api.answerInteraction({ requestId, allow: true });
        });

        expect(result).toMatchObject({ isError: false, content: allowed });
      } finally {
        gw.worker.finish(scope.threadId, scope.turnId);
      }
    }, 20_000);
});
