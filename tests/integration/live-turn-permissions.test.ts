/** Owner-only live changes cross the UI RPC, worker link, ordered journal and gateway authorization. */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { create, fromJson } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { AgentTool, InteractionKind, PermissionMode, Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import {
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  CLAUDE_LIVE_PERMISSIONS_CAPABILITY,
  REMOTE_DEVICE_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { enableDesktop, desktopAction, desktopSideThread } from "./support/desktop-automation.ts";
import { fakeConnector } from "./support/connector.ts";
import { expireLocalAutomationLeases } from "../../apps/gateway/src/core/automation-leases.ts";
import { busState } from "../../apps/gateway/src/core/agent-bus-context.ts";
import { checkScope, readScope } from "../../apps/gateway/src/remote-devices/access.ts";
import { eventually, failure, startTestGateway, type CommandHandler, type TestGateway } from "./support/gateway.ts";

const capabilities = [
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  CLAUDE_LIVE_PERMISSIONS_CAPABILITY,
  REMOTE_DEVICE_CAPABILITY,
  "full_access",
  "agent_tools_v1",
];

const models = [
  { provider: Provider.CLAUDE, profileId: "native", models: [{ id: "claude-test", isDefault: true }] },
  { provider: Provider.CODEX, profileId: "native", models: [{ id: "codex-test", isDefault: true }] },
];

describe.skipIf(!dockerAvailable)("live Claude permissions through gateway and scripted worker", () => {
  let gw: TestGateway;
  let connector: ReturnType<typeof fakeConnector>;
  let projectId = "";

  const query = <A extends object>(statement: string, params: string[] = []) =>
    gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(statement, params)));

  const apply = ((value, reply) => {
    if (!("threadId" in value && "turnId" in value && "permissionMode" in value))
      throw new Error("Expected live turn permissions");
    gw.worker.emit(value.threadId, value.turnId, {
      case: "turnPermissionsChanged",
      value: { permissionMode: value.permissionMode },
    });
    reply(true);
  }) satisfies CommandHandler;

  beforeAll(async () => {
    connector = fakeConnector();
    gw = await startTestGateway({ worker: { claude: true, models, hello: { capabilities, host: { os: "darwin" } } } });
    gw.worker.holdTurns = true;
    gw.worker.handlers.set("updateTurnPermissions", apply);
    projectId = (await gw.api.createProject({ name: "Live permissions" })).project!.id;
  }, 60_000);
  afterAll(async () => {
    await connector?.close();
    await gw?.close();
  }, 30_000);

  async function running(
    mode = PermissionMode.ASK,
    workerId = gw.workerId,
    worker = gw.worker,
    provider = Provider.CLAUDE,
  ) {
    const workspace = (
      await gw.api.createWorkspace({ projectId, workerId, rootPath: `/repo/live-permissions-${crypto.randomUUID()}` })
    ).workspace!;

    const thread = (
      await gw.api.createThread({
        projectId,
        workspaceId: workspace.id,
        provider,
        model: provider === Provider.CLAUDE ? "claude-test" : "codex-test",
        permissionMode: mode,
      })
    ).thread!;

    await worker.createdThread(thread.id);
    worker.holdTurns = true;

    const turn = (await gw.api.sendMessage({ threadId: thread.id, text: "Work", clientRequestId: crypto.randomUUID() }))
      .turn!;

    expect(
      await eventually(
        () => gw.runtime.runPromise(GatewayStore.use((s) => s.runningTurn(thread.id))),
        (current) => current?.id === turn.id,
      ),
    ).toBeDefined();

    return { threadId: thread.id, turnId: turn.id };
  }

  const change = (scope: { threadId: string; turnId: string }, permissionMode: PermissionMode) =>
    gw.api.updateTurnPermissions({ ...scope, permissionMode });

  function expectNoPermissionUpdate(worker: TestGateway["worker"], since: number) {
    expect(worker.commands.slice(since).filter((command) => command.case === "updateTurnPermissions")).toEqual([]);
  }

  const pending = (scope: { threadId: string }) =>
    gw.runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(scope.threadId)));

  async function ask(scope: { threadId: string; turnId: string }, kind = InteractionKind.PERMISSION) {
    const requestId = crypto.randomUUID();
    gw.worker.ask({
      ...scope,
      requestId,
      kind,
      toolName: kind === InteractionKind.PERMISSION ? "Bash" : "AskUserQuestion",
      requestJson: "{}",
    });
    expect(
      await eventually(
        () => pending(scope),
        (rows) => rows.some((r) => r.requestId === requestId),
      ),
    ).toContainEqual(expect.objectContaining({ requestId }));

    return requestId;
  }

  function hold() {
    const received = Promise.withResolvers<void>();
    let complete = () => {};

    gw.worker.handlers.set("updateTurnPermissions", (value, reply) => {
      complete = () => apply(value, reply);
      received.resolve();
    });

    return {
      received: received.promise,
      complete: () => complete(),
      restore: () => gw.worker.handlers.set("updateTurnPermissions", apply),
    };
  }

  test("capability is exposed; owner, enum and exact active turn are enforced before dispatch", async () => {
    const scope = await running();
    const before = gw.worker.commands.length;
    const owner = await gw.runtime.runPromise(GatewayStore.use((s) => s.ensureUser("other@localhost", "Other")));
    const foreignId = crypto.randomUUID();
    await query(
      `INSERT INTO threads (id,project_id,owner_user_id,kind,root_thread_id,depth,runtime,provider,worker_id,workspace_id,cwd,title,status)
       SELECT $1::uuid,project_id,$2::uuid,'main',$1::uuid,0,runtime,provider,worker_id,workspace_id,cwd,'Private thread','idle'
         FROM threads WHERE id=$3::uuid`,
      [foreignId, owner, scope.threadId],
    );
    expect(await failure(change({ ...scope, threadId: foreignId }, PermissionMode.FULL_ACCESS))).toContain("not found");
    expect(await failure(change({ ...scope, threadId: crypto.randomUUID() }, PermissionMode.FULL_ACCESS))).toContain(
      "not found",
    );
    expect(await failure(change({ ...scope, turnId: crypto.randomUUID() }, PermissionMode.FULL_ACCESS))).toContain(
      "running",
    );
    expect(await failure(change(scope, PermissionMode.UNSPECIFIED))).toContain("Choose a permission mode");
    expect(
      await failure(
        gw.api.updateTurnPermissions(fromJson(ui.UpdateTurnPermissionsRequestSchema, { ...scope, permissionMode: 99 })),
      ),
    ).toContain("unknown permission mode");
    expectNoPermissionUpdate(gw.worker, before);
    expect((await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId)?.claudeLivePermissions).toBe(true);
  });

  test("a non-Claude running turn is refused before reaching the worker", async () => {
    const scope = await running(PermissionMode.ASK, gw.workerId, gw.worker, Provider.CODEX);
    const before = gw.worker.commands.length;
    expect(await failure(change(scope, PermissionMode.FULL_ACCESS))).toContain("only for Claude");
    expectNoPermissionUpdate(gw.worker, before);
  });

  test("legacy and opted-out workers refuse without fallback; offline workers require reconnect", async () => {
    for (const caps of [[], [CLAUDE_LIVE_PERMISSIONS_CAPABILITY]]) {
      const edge = await gw.addWorker("Limited worker");

      const worker = await gw.connect(edge.workerId, edge.credential, undefined, {
        claude: true,
        models,
        hello: { capabilities: caps },
      });

      const scope = await running(PermissionMode.ASK, edge.workerId, worker);
      const before = worker.commands.length;
      expect(await failure(change(scope, PermissionMode.FULL_ACCESS))).toContain(
        caps.length ? "Full access is not available" : "Update this thread's worker",
      );
      expectNoPermissionUpdate(worker, before);
      worker.link.close();
      await eventually(
        async () => gw.core.online.has(edge.workerId),
        (online) => !online,
      );
      expect(await failure(change(scope, PermissionMode.ASK))).toContain("offline");
    }
  });

  test("Full access durably answers permissions present before and during the switch; questions and denials stay intact", async () => {
    const scope = await running();
    const expired = await ask(scope);
    await query("UPDATE interaction_requests SET expires_at=now()-interval '1 second' WHERE id=$1::uuid", [expired]);
    const permission = await ask(scope);
    const denied = await ask(scope);
    const question = await ask(scope, InteractionKind.QUESTION);
    const elicitation = await ask(scope, InteractionKind.ELICITATION);
    await gw.api.answerInteraction({ requestId: denied, allow: false });
    const gate = hold();
    const switching = change(scope, PermissionMode.FULL_ACCESS);
    await gate.received;

    try {
      const arriving = await ask(scope);
      gate.complete();
      expect((await switching).turn?.permissionMode).toBe(PermissionMode.FULL_ACCESS);
      expect((await pending(scope)).map((r) => r.requestId).sort()).toEqual([question, elicitation].sort());
      expect(
        await query("SELECT id,status,answered_by FROM interaction_requests WHERE id=ANY($1::uuid[]) ORDER BY id", [
          `{${[expired, permission, arriving, denied].join(",")}}`,
        ]),
      ).toEqual(
        [expired, permission, arriving, denied].sort().map((id) => ({
          id,
          status: id === expired ? "expired" : id === denied ? "declined" : "allowed",
          answered_by: id === expired ? null : gw.userId,
        })),
      );

      const counts = await query<{ ends: number }>(
        "SELECT count(*)::int AS ends FROM thread_events WHERE thread_id=$1::uuid AND kind='item_completed' AND item_id=ANY($2::text[])",
        [scope.threadId, `{interaction-${expired},interaction-${permission},interaction-${arriving}}`],
      );

      expect(counts).toEqual([{ ends: 3 }]);
      expect((await gw.api.getThread({ threadId: scope.threadId })).thread?.permissionMode).toBe(PermissionMode.ASK);
    } finally {
      gate.complete();
      gate.restore();
      await switching;
    }
  });

  test("Full access sends one live decision and acknowledges an expired request on the same link", async () => {
    const scope = await running(PermissionMode.FULL_ACCESS);
    const request = { ...scope, kind: InteractionKind.PERMISSION, toolName: "Bash", requestJson: "{}" };
    const requestId = crypto.randomUUID();
    const expired = crypto.randomUUID();
    gw.worker.ask({ ...request, requestId });
    // The next response on the ordered link also confirms the first request finished processing.
    gw.worker.ask({ ...request, requestId: expired, expiresAt: timestampFromMs(1) });
    const ack = await eventually(async () => gw.worker.interactionResponses.get(expired), Boolean);
    expect(ack).toMatchObject({ cancelled: true, allow: false });
    expect(gw.worker.interactionAnswers.filter((r) => r.requestId === requestId)).toEqual([{ requestId, allow: true }]);
  });

  test("Full auto never autoapproves a previously unconfined native Bash request", async () => {
    const scope = await running();
    const requestId = await ask(scope);
    await change(scope, PermissionMode.FULL_AUTO);
    expect((await pending(scope)).map((r) => r.requestId)).toEqual([requestId]);
    expect(gw.worker.interactionResponses.has(requestId)).toBe(false);
  });

  test("failed switch preserves the applied mode and has no durable command to replay", async () => {
    const scope = await running();
    gw.worker.handlers.set("updateTurnPermissions", (_value, reply) =>
      reply(false, { errorCode: "HARNESS_ERROR", errorMessage: "SDK refused live permissions" }),
    );

    try {
      expect(await failure(change(scope, PermissionMode.FULL_ACCESS))).toContain("SDK refused");
      expect(
        (await gw.runtime.runPromise(GatewayStore.use((s) => s.runningTurn(scope.threadId))))?.permission_mode,
      ).toBe("ASK");
      expect(await query("SELECT id FROM worker_commands WHERE kind='updateTurnPermissions'")).toEqual([]);
    } finally {
      gw.worker.handlers.set("updateTurnPermissions", apply);
    }
  });

  test("rapid picks serialize and only the acknowledged old turn changes when the next turn starts", async () => {
    const scope = await running();
    const gate = hold();
    const first = change(scope, PermissionMode.FULL_ACCESS);
    await gate.received;
    const second = change(scope, PermissionMode.READ_ONLY);
    gate.restore();

    try {
      gate.complete();
      expect((await first).turn?.permissionMode).toBe(PermissionMode.FULL_ACCESS);
      expect((await second).turn?.permissionMode).toBe(PermissionMode.READ_ONLY);
      const finishing = hold();
      const last = change(scope, PermissionMode.FULL_ACCESS);
      await finishing.received;
      gw.worker.finish(scope.threadId, scope.turnId);
      await eventually(
        () => gw.api.getThread({ threadId: scope.threadId }),
        (r) => r.thread?.status === "idle",
      );

      const next = (
        await gw.api.sendMessage({ threadId: scope.threadId, text: "Next", clientRequestId: crypto.randomUUID() })
      ).turn!;

      expect(await eventually(async () => gw.worker.turnModes.has(next.id), Boolean)).toBe(true);
      finishing.complete();
      expect((await last).turn).toMatchObject({
        id: scope.turnId,
        status: "completed",
        permissionMode: PermissionMode.FULL_ACCESS,
      });
      expect(gw.worker.turnModes.get(next.id)?.turn).toBe(PermissionMode.ASK);
      expect(
        (await gw.runtime.runPromise(GatewayStore.use((s) => s.runningTurn(scope.threadId))))?.permission_mode,
      ).toBe("ASK");
      finishing.restore();
    } finally {
      gate.complete();
      gate.restore();
      await Promise.allSettled([first, second]);
    }
  });

  async function automation(scope: { threadId: string; turnId: string }) {
    return gw.worker.callTool({
      ...scope,
      tool: "authorize_local_automation",
      args: { tool: AgentTool.BROWSER, name: "browser_click", arguments: "{}" },
      expiresAt: new Date(Date.now() + 15_000),
    });
  }

  test("gateway automation waits for a restrictive switch and pending automation advances after elevation", async () => {
    gw.worker.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" }] },
    });
    await eventually(
      () => gw.api.getOverview({}),
      (o) => o.workers.find((w) => w.id === gw.workerId)?.agentTools.length === 3,
    );
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.BROWSER, enabled: true });
    const scope = await running(PermissionMode.FULL_AUTO);
    const device = await readScope(gw.core, scope.threadId, scope.turnId);
    const gate = hold();
    const switching = change(scope, PermissionMode.READ_ONLY);
    await gate.received;
    const publication = failure(checkScope(gw.core, device, scope.turnId, true));
    let answered = false;

    const blocked = automation(scope).then((result) => {
      answered = true;

      return result;
    });

    try {
      await gw.api.getThread({ threadId: scope.threadId });
      expect(answered).toBe(false);
      // The outgoing result must release WorkerLink so the pending permission command can get its ACK.
      expect(await Promise.race([publication, Promise.resolve("still pending")])).toContain(
        "Turn permissions are changing",
      );
      gate.complete();
      await switching;
      expect((await blocked).isError).toBe(true);
    } finally {
      gate.complete();
      gate.restore();
      await Promise.allSettled([switching, blocked, publication]);
    }

    for (const mode of [PermissionMode.FULL_ACCESS, PermissionMode.FULL_AUTO]) {
      const asking = await running();
      const call = automation(asking);
      expect(
        await eventually(
          () => pending(asking),
          (rows) => rows.length === 1,
        ),
      ).toHaveLength(1);
      await change(asking, mode);
      expect((await call).isError).toBe(false);
      expect(await pending(asking)).toEqual([]);
      expect(
        await query("SELECT status FROM interaction_requests WHERE thread_id=$1::uuid", [asking.threadId]),
      ).toEqual([{ status: "allowed" }]);
    }
  }, 30_000);

  const target = { window_id: "w-123", app: "Mag.exe", pid: 123, created: "133760088124123456" };
  const request = "desktop_request_elevated_input";
  const click = "desktop_elevated_click";
  const press = "desktop_elevated_press";
  const end = "desktop_end_elevated_input";

  const desktop = (
    scope: { threadId: string; turnId: string },
    name: string,
    id: string,
    input: Record<string, string | number | boolean> = target,
  ) => desktopAction(gw, scope, name, id, input);

  async function card(scope: { threadId: string }) {
    const rows = await eventually(
      () => pending(scope),
      (current) => current.length === 1,
    );

    expect(rows).toHaveLength(1);

    return rows[0]!;
  }

  const background = "desktop_background";
  const windows = { action: "windows", app: "Text Editor", locked: false };
  const admitted = { isError: false, content: "desktop-background-approved-v1" };

  test("background access follows the active mode on the first action and after a downgrade", async () => {
    await enableDesktop(gw);
    const scope = await running(PermissionMode.READ_ONLY);
    expect((await desktop(scope, background, "", windows)).isError).toBe(true);

    for (const mode of [PermissionMode.FULL_AUTO, PermissionMode.FULL_ACCESS]) {
      await change(scope, mode);
      expect(await desktop(scope, background, "", windows)).toMatchObject(admitted);
      expect(await desktop(scope, background, "", { ...windows, app: "Other" })).toMatchObject(admitted);
      expect((await desktop(scope, background, "", { ...windows, action: "click" })).isError).toBe(true);
      expect(await pending(scope)).toEqual([]);
    }

    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled: false });
    expect((await desktop(scope, background, "", windows)).isError).toBe(true);
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled: true });

    for (const mode of [PermissionMode.ASK, PermissionMode.ACCEPT_EDITS]) {
      await change(scope, mode);
      const first = desktop(scope, background, "", windows);
      await gw.api.answerInteraction({ requestId: (await card(scope)).requestId, allow: true });
      expect(await first).toMatchObject(admitted);

      const field = {
        app: windows.app,
        locked: false,
        controlRole: "textfield",
        action: "set_value",
        window_id: "w-23",
        ref_id: "@abc:e1",
      };

      const action = desktop(scope, background, "", { ...field, value: "private field contents" });
      const prompt = await card(scope);
      expect(prompt.requestJson).not.toContain("private field contents");
      expect(JSON.parse(prompt.requestJson)).toEqual({
        description: "The agent wants to replace the contents of a text field in “Text Editor”.",
        input: field,
      });
      await gw.api.answerInteraction({ requestId: prompt.requestId, allow: false });
      expect((await action).isError).toBe(true);
    }
  }, 30_000);

  test("turning locked use off and on invalidates the waiting request even in the same turn", async () => {
    await enableDesktop(gw);
    const scope = await running();

    const toggle = (allowLockedUse: boolean) =>
      gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled: true, allowLockedUse });

    const action = () => desktop(scope, background, "", { ...windows, locked: true });

    await toggle(true);
    const first = action();
    const prompt = await card(scope);
    expect(JSON.parse(prompt.requestJson)).toMatchObject({
      description: "The agent wants to list the open windows of “Text Editor” while your Mac is locked.",
    });
    await toggle(false);
    await toggle(true);
    expect((await first).isError).toBe(true);
    expect(await pending(scope)).toEqual([]);
    const second = action();
    const next = await card(scope);
    expect(next.requestId).not.toBe(prompt.requestId);
    await gw.api.answerInteraction({ requestId: next.requestId, allow: true });
    expect((await second).content).toBe("desktop-background-locked-approved-v1");
    await toggle(false);
  }, 30_000);

  test("a background request in a side thread waits for the owner or a live switch to Sandbox", async () => {
    await enableDesktop(gw);
    const parent = await running(PermissionMode.FULL_AUTO);
    const scope = await desktopSideThread(gw, parent);
    await change(scope, PermissionMode.ASK);
    const first = desktop(scope, background, "", windows);
    const prompt = await card(scope);
    expect(prompt).toMatchObject({
      kind: InteractionKind.PERMISSION,
      routedTo: "human",
      toolName: "agent-desktop · desktop_background",
    });
    expect(JSON.parse(prompt.requestJson)).toMatchObject({
      input: windows,
      description: expect.stringContaining("list the open windows of “Text Editor”"),
    });

    const attempt = await gw.worker.callTool({
      ...parent,
      tool: "answer_interaction",
      args: { request_id: prompt.requestId, response: "allow" },
    });

    expect(attempt.content).toBe("this interaction is answered by the user");
    expect(
      await failure(
        gw.api.answerInteraction({
          requestId: prompt.requestId,
          allow: true,
          desktopInputScope: ui.DesktopInputScope.THREAD,
        }),
      ),
    ).toContain("Invalid desktop access scope");
    expect(
      await failure(gw.api.answerInteraction({ requestId: prompt.requestId, allow: true, allowForSession: true })),
    ).toContain("Session access is unavailable");
    await change(scope, PermissionMode.FULL_AUTO);
    expect(await first).toMatchObject(admitted);
    expect(await pending(scope)).toEqual([]);
  }, 30_000);

  test("desktop elevation in a side thread waits for the owner or a live switch to Full access", async () => {
    await enableDesktop(gw);
    const parent = await running(PermissionMode.FULL_AUTO);
    const scope = await desktopSideThread(gw, parent);
    await change(scope, PermissionMode.ASK);
    const id = crypto.randomUUID();
    const result = desktop(scope, request, id);
    const prompt = await card(scope);
    expect(prompt).toMatchObject({
      kind: InteractionKind.PERMISSION,
      routedTo: "human",
      toolName: "agent-desktop · desktop_request_elevated_input",
    });
    expect(JSON.parse(prompt.requestJson)).toMatchObject({
      input: target,
      description: expect.stringContaining("Mag.exe"),
    });

    const attempt = await gw.worker.callTool({
      ...parent,
      tool: "answer_interaction",
      args: { request_id: prompt.requestId, response: "allow" },
    });

    expect(attempt.content).toBe("this interaction is answered by the user");
    const approval = create(ui.AnswerInteractionRequestSchema, { requestId: prompt.requestId, allow: true });
    expect(await failure(gw.core.answerInteraction(approval, { linkedBotId: crypto.randomUUID() }))).toContain(
      "Only the owner",
    );
    expect(
      await failure(gw.api.answerInteraction({ requestId: prompt.requestId, allow: true, allowForSession: true })),
    ).toContain("Session access is unavailable");
    expect((await desktop(scope, click, id)).isError).toBe(true);
    await change(scope, PermissionMode.FULL_ACCESS);
    expect(await result).toMatchObject({ isError: false, content: "desktop-elevation-approved-v1" });
    gw.worker.link.send({ case: "localAutomationFinished", value: { callId: id } });
    expect((await desktop(scope, click, id, { ...target, x: 10, y: 20 })).isError).toBe(false);
    expect((await desktop(parent, click, id)).isError).toBe(true);
    expect((await desktop(scope, press, "", { ...target, elevationId: id })).isError).toBe(true);
    expect((await desktop(scope, press, crypto.randomUUID())).isError).toBe(true);

    for (const mismatch of [
      { window_id: "w-124" },
      { pid: 124 },
      { app: "Other.exe" },
      { created: "133760088124123457" },
    ])
      expect((await desktop(scope, click, id, { ...target, ...mismatch })).isError).toBe(true);
    expect((await desktop(scope, press, id, { ...target, combo: "enter" })).isError).toBe(false);

    await change(scope, PermissionMode.ASK);
    const waiting = desktop(scope, press, id);
    const action = await card(scope);
    await change(scope, PermissionMode.FULL_ACCESS);
    expect((await waiting).isError).toBe(false);
    expect(await gw.runtime.runPromise(GatewayStore.use((s) => s.interactionAnswer(action.requestId)))).toMatchObject({
      automatic: true,
    });
    await change(scope, PermissionMode.ASK);
    const queued = desktop(scope, click, id);
    expect((await card(scope)).toolName).toContain(click);
    expect((await desktop(scope, end, id)).isError).toBe(false);
    expect((await queued).isError).toBe(true);
    expect(await pending(scope)).toEqual([]);
    await change(scope, PermissionMode.FULL_ACCESS);
    expect((await desktop(scope, press, id)).isError).toBe(true);
  }, 30_000);

  async function nextTurn({ threadId, turnId }: { threadId: string; turnId: string }) {
    gw.worker.finish(threadId, turnId);
    expect(
      (
        await eventually(
          () => gw.api.getThread({ threadId }),
          (r) => r.thread?.status === "idle",
        )
      ).thread?.status,
    ).toBe("idle");
    const turn = (await gw.api.sendMessage({ threadId, text: "Next", clientRequestId: crypto.randomUUID() })).turn!;
    expect(
      (
        await eventually(
          () => gw.runtime.runPromise(GatewayStore.use((s) => s.runningTurn(threadId))),
          (r) => r?.id === turn.id,
        )
      )?.id,
    ).toBe(turn.id);

    return { threadId, turnId: turn.id };
  }

  test("desktop consent follows the chosen turn or thread across apps, never another thread or a new worker grant", async () => {
    await enableDesktop(gw);
    const scope = await running();
    const other = { window_id: "w-555", app: "Other.exe", pid: 555, created: "133760088124123499" };
    const first = crypto.randomUUID();
    const initial = desktop(scope, request, first);
    const prompt = await card(scope);
    expect(JSON.parse(prompt.requestJson)).toMatchObject({ desktopInputScopes: true });
    await gw.api.answerInteraction({
      requestId: prompt.requestId,
      allow: true,
      desktopInputScope: ui.DesktopInputScope.TURN,
    });
    expect((await initial).content).toBe("desktop-elevation-approved-v1");
    expect((await desktop(scope, click, first, other)).isError).toBe(true);
    expect((await desktop(scope, click, first)).isError).toBe(false);
    expect((await desktop(scope, end, first)).isError).toBe(false);
    const second = crypto.randomUUID();
    expect((await desktop(scope, request, second, other)).content).toBe("desktop-elevation-approved-v1");
    expect((await desktop(scope, press, second, other)).isError).toBe(false);
    expect(await pending(scope)).toEqual([]);
    const next = await nextTurn(scope);
    expect((await desktop(next, click, second, other)).isError).toBe(true);
    const third = desktop(next, request, crypto.randomUUID());
    await gw.api.answerInteraction({
      requestId: (await card(next)).requestId,
      allow: true,
      desktopInputScope: ui.DesktopInputScope.THREAD,
    });
    expect((await third).content).toBe("desktop-elevation-approved-v1");
    const later = await nextTurn(next);
    const renewed = crypto.randomUUID();
    expect((await desktop(later, request, renewed, other)).content).toBe("desktop-elevation-approved-v1");
    expect((await desktop(later, click, renewed, other)).isError).toBe(false);
    const another = await running();
    const separate = desktop(another, request, crypto.randomUUID());
    await gw.api.answerInteraction({ requestId: (await card(another)).requestId, allow: false });
    expect((await separate).isError).toBe(true);
    await change(later, PermissionMode.READ_ONLY);
    expect((await desktop(later, request, crypto.randomUUID())).isError).toBe(true);
    await change(later, PermissionMode.ASK);

    for (const enabled of [false, true])
      await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled });
    const after = desktop(later, request, crypto.randomUUID());
    await gw.api.answerInteraction({ requestId: (await card(later)).requestId, allow: false });
    expect((await after).isError).toBe(true);
  }, 30_000);

  test("an owner approval during a switch to Read only cannot enable desktop input", async () => {
    await enableDesktop(gw);
    const scope = await running(PermissionMode.ASK);
    const id = crypto.randomUUID();
    const waiting = desktop(scope, request, id);
    const prompt = await card(scope);
    const gate = hold();
    const switching = change(scope, PermissionMode.READ_ONLY);
    await gate.received;

    try {
      await gw.api.answerInteraction({
        requestId: prompt.requestId,
        allow: true,
        desktopInputScope: ui.DesktopInputScope.THREAD,
      });
    } finally {
      gate.complete();
      gate.restore();
      await switching;
    }

    expect((await waiting).isError).toBe(true);
    await change(scope, PermissionMode.ASK);
    expect((await desktop(scope, press, id)).isError).toBe(true);
    const again = desktop(scope, request, crypto.randomUUID());
    await gw.api.answerInteraction({ requestId: (await card(scope)).requestId, allow: false });
    expect((await again).isError).toBe(true);
  }, 30_000);

  test.each([request, background])(
    "revoking access to %s while an answer is waiting prevents reuse after re-enabling",
    async (name) => {
      await enableDesktop(gw);
      const scope = await running();

      const askDesktop = () =>
        name === background ? desktop(scope, name, "", windows) : desktop(scope, name, crypto.randomUUID());

      const waiting = askDesktop();
      const prompt = await card(scope);
      const gate = hold();
      const switching = change(scope, PermissionMode.FULL_AUTO);
      await gate.received;

      try {
        await gw.api.answerInteraction({
          requestId: prompt.requestId,
          allow: true,
          ...(name === request && { desktopInputScope: ui.DesktopInputScope.THREAD }),
        });

        for (const enabled of [false, true])
          await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled });
      } finally {
        gate.complete();
        gate.restore();
        await switching;
      }

      expect((await waiting).isError).toBe(true);
      await change(scope, PermissionMode.ASK);
      const again = askDesktop();
      await gw.api.answerInteraction({ requestId: (await card(scope)).requestId, allow: false });
      expect((await again).isError).toBe(true);
    },
    30_000,
  );

  test("an automatic Windows decision cannot authorize a connection after a downgrade to Ask", async () => {
    await enableDesktop(gw);
    const scope = await running(PermissionMode.FULL_AUTO);
    const id = crypto.randomUUID();
    const tools = gw.core.agentTools;
    const authorize = tools.authorizePreview.bind(tools);
    let downgraded = false;

    const check = spyOn(tools, "authorizePreview").mockImplementation(async (...args) => {
      const result = await authorize(...args);

      // Downgrade after the durable decision, before the worker gets permission to launch UAC.
      if (
        !downgraded &&
        (await query("SELECT id FROM interaction_requests WHERE id=$1 AND status='allowed'", [id])).length
      ) {
        await change(scope, PermissionMode.ASK);
        downgraded = true;
      }

      return result;
    });

    try {
      expect((await desktop(scope, request, id)).isError).toBe(true);
      expect(downgraded).toBe(true);
      expect((await desktop(scope, click, id)).isError).toBe(true);
    } finally {
      check.mockRestore();
    }
  }, 30_000);

  test("desktop elevation respects Read only, grant withdrawal, the five-minute deadline and single-use IDs", async () => {
    await enableDesktop(gw);
    const scope = await running(PermissionMode.READ_ONLY);
    expect((await desktop(scope, request, crypto.randomUUID())).isError).toBe(true);
    await change(scope, PermissionMode.ACCEPT_EDITS);
    const denied = desktop(scope, request, crypto.randomUUID());
    await gw.api.answerInteraction({ requestId: (await card(scope)).requestId, allow: false });
    expect((await denied).isError).toBe(true);

    await change(scope, PermissionMode.FULL_ACCESS);
    const id = crypto.randomUUID();
    expect((await desktop(scope, request, id)).content).toBe("desktop-elevation-approved-v1");
    await change(scope, PermissionMode.ASK);
    const again = desktop(scope, request, crypto.randomUUID());
    await gw.api.answerInteraction({ requestId: (await card(scope)).requestId, allow: false });
    expect((await again).isError).toBe(true);
    await change(scope, PermissionMode.FULL_AUTO);

    const grant = (enabled: boolean) =>
      gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled });

    await grant(false);
    expect((await desktop(scope, press, id)).isError).toBe(true);
    await grant(true);
    expect((await desktop(scope, press, id)).isError).toBe(true);
    const freshId = crypto.randomUUID();
    expect((await desktop(scope, request, freshId)).content).toBe("desktop-elevation-approved-v1");
    const connection = gw.core.link.connections.get(gw.workerId)!;
    expireLocalAutomationLeases(gw.core, connection, Date.now() + 290_000);
    expect((await desktop(scope, press, freshId)).isError).toBe(false);
    expireLocalAutomationLeases(gw.core, connection, Date.now() + 300_000);
    expect((await desktop(scope, press, freshId)).isError).toBe(true);
    expireLocalAutomationLeases(gw.core, connection, Date.now() + 311_000);
    expect((await desktop(scope, request, freshId)).isError).toBe(true);
    expect(await pending(scope)).toEqual([]);
  }, 30_000);

  test("a connector write approved after a live downgrade is rejected before the MCP call", async () => {
    const account = (
      await gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Live permission connector",
        url: connector.url,
        authKind: "headers",
        token: connector.secret,
      })
    ).account!;

    const tools = (await gw.api.testConnector({ accountId: account.id })).tools;
    const write = tools.find((tool) => tool.remoteName === "write_marker")!;
    await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      projectIds: [projectId],
    });
    const scope = await running(PermissionMode.ASK);
    const callId = crypto.randomUUID();

    const waiting = gw.worker.callTool({
      ...scope,
      callId,
      connectorAccountId: account.id,
      tool: write.name,
      args: { marker: "must-not-write" },
    });

    await eventually(
      () => pending(scope),
      (rows) => rows.some((row) => row.requestId === callId),
    );
    await change(scope, PermissionMode.READ_ONLY);
    await gw.api.answerInteraction({ requestId: callId, allow: true });
    expect((await waiting).isError).toBe(true);
    expect(connector.calls).toHaveLength(0);
  });

  test("a spawn during a held downgrade waits and inherits the applied Read only mode", async () => {
    const scope = await running(PermissionMode.FULL_ACCESS);
    const gate = hold();
    const switching = change(scope, PermissionMode.READ_ONLY);
    await gate.received;
    const entered = Promise.withResolvers<void>();
    const host = gw.core.bus[busState].host;
    const mutation = host.permissionMutation;

    if (!mutation) throw new Error("Gateway spawn permission serialization is missing");

    const observing = spyOn(host, "permissionMutation").mockImplementation((threadId, perform) => {
      entered.resolve();

      return mutation(threadId, perform);
    });

    const spawning = gw.worker.callTool({
      ...scope,
      tool: "spawn_thread",
      args: { title: "Child after downgrade", prompt: "Read the project", notify: false },
    });

    try {
      await entered.promise;
      expect(await query("SELECT id FROM threads WHERE parent_thread_id=$1::uuid", [scope.threadId])).toEqual([]);
      gate.complete();
      await switching;
      expect((await spawning).isError).toBe(false);
      expect(
        await query("SELECT settings->>'permissionMode' AS mode FROM threads WHERE parent_thread_id=$1::uuid", [
          scope.threadId,
        ]),
      ).toEqual([{ mode: "READ_ONLY" }]);
    } finally {
      observing.mockRestore();
      gate.complete();
      gate.restore();
      await Promise.allSettled([switching, spawning]);
    }
  });
});
