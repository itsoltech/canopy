import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AgentTool, InteractionKind, PermissionMode, Provider, type bots } from "@canopy/contracts";
import { parseObject, str } from "@canopy/domain/json";
import { DESKTOP_LOCKED_USE_CAPABILITY, LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { waitForTurn } from "./fixtures/bot-room-finish.ts";
import { enableDesktop } from "./support/desktop-automation.ts";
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

  let gw: ScriptedTestGateway;
  let workspaceId: string;
  let projectId: string;

  beforeAll(async () => {
    const paths = os === "win32" ? { scratchRoot: "C:\\worker-data\\scratch", homeDirectory: "C:\\Users\\test" } : {};
    gw = await startScriptedSqliteTestGateway({ worker: { hello: { host: { os }, capabilities, ...paths } } });
    projectId = (await gw.api.createProject({ name: "Desktop" })).project!.id;
    const rootPath = os === "win32" ? "C:\\repo" : "/repo";
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;
    await enableDesktop(gw);
    gw.core.bots.start();
    gw.worker.holdTurns = true;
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

  async function delegate(tool: "start_thread" | "use_desktop") {
    const { bot } = await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name: tool === "use_desktop" ? "Computer only" : "Desktop coordinator",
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

    if (tool === "use_desktop")
      await gw.api.updateBot({
        botId,
        configuration: bot!.configuration,
        projectScope: { allProjects: false, projectIds: [] },
      });

    const prompt = "Inspect the editor";
    await gw.api.sendBotMessage({ botId, text: prompt, clientRequestId: crypto.randomUUID() });
    const { turnId } = await waitForTurn(gw, botId);
    const source = { botId, threadId: botId, turnId };

    const start = gw.worker.callTool({
      ...source,
      tool,
      args: {
        ...(tool === "start_thread" && {
          project_id: projectId,
          workspace_id: workspaceId,
          required_agent_tool: "desktop",
        }),
        worker_id: gw.workerId,
        provider: "codex",
        provider_instance: "native",
        prompt,
      },
    });

    // Full access does not cover this computer. The thread's own permissions still apply afterwards.
    const { cards, previewTurns } = await botChat(gw, botId, (chat) =>
      chat.approvals.some((a) => a.status === "pending"),
    );

    expect(previewTurns).toEqual([]);
    expect(cards).toMatchObject([
      {
        turnId,
        kind: "approval",
        ruleOptions: [{ kind: "desktop", targetId: gw.workerId }],
      },
    ]);
    await gw.api.answerBotApproval({ approvalId: cards[0]!.id, approve: true });
    const started = await start;
    expect(started.isError, started.content).toBe(false);
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);
    const target = parseObject(started.resultJson);
    const scope = await running(str(target["thread_id"]));
    expect(scope.turnId).toBe(str(target["turn_id"]));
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
    const { source, scope } = await delegate("start_thread");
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

  test("a bot without projects shows its approved computer and routes the thread's decision to the owner", async () => {
    const { source, scope } = await delegate("use_desktop");
    const { botId } = source;

    try {
      // The delegated agent must not gain a wider route to the owner's projects than the bot itself.
      for (const tool of ["list_agents", "list_threads", "list_project_secrets", "start_thread"]) {
        const args = tool === "start_thread" ? { title: "Test", prompt: "Check other projects" } : {};
        const response = await gw.worker.callTool({ ...scope, tool, args });
        expect(response.isError).toBe(true);
        expect(response.content).toContain("desktop task");
      }

      expect((await botChat(gw, botId)).previewTurns).toMatchObject([{ ...scope, desktopComputer: "laptop" }]);
      expect((await gw.api.listBotDelegatedThreads({ botId })).threads).toMatchObject([
        { threadId: scope.threadId, state: "working", desktopComputer: "laptop" },
      ]);

      const result = await request(scope, async (requestId) => {
        expect((await botChat(gw, botId)).cards).toMatchObject([
          { ...scope, botId, requestId, threadTurnStartedByBot: true, ruleOptions: [] },
        ]);
        const { approval } = await gw.api.answerBotApproval({ approvalId: requestId, approve: true });
        expect(approval).toMatchObject({ requestId, status: "approved" });
      });

      expect(result).toMatchObject({ isError: false, content: allowed });
    } finally {
      gw.worker.finish(scope.threadId, scope.turnId);
      gw.worker.finish(botId, source.turnId);
    }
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
