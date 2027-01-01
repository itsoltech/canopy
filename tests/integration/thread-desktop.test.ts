import { expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider } from "@canopy/contracts";
import { parseJson, type JsonObject } from "@canopy/domain/json";
import { REMOTE_DESKTOP_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY } from "@canopy/domain/release/protocol";
import { desktopError } from "@canopy/domain/remote-desktop-errors";
import { GatewayStore } from "@canopy/gateway/store";
import { addDesktop, automationCommands, desktopRevision } from "./support/desktop-automation.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { desktopPrompt, expectThreadDesktop } from "./support/thread-desktop.ts";

const capabilities = [REMOTE_DESKTOP_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY];

async function start(gw: ScriptedTestGateway, permissionMode: PermissionMode) {
  gw.worker.holdTurns = true;
  const project = (await gw.api.getOverview({})).projects.find((p) => p.kind === "scratch")!;
  const workspaceId = project.workspaces.find((w) => w.workerId === gw.workerId)!.id;

  const { thread } = await gw.api.createThread({
    projectId: project.id,
    workspaceId,
    provider: Provider.CODEX,
    permissionMode,
  });

  const threadId = thread!.id;

  const { turn } = await gw.api.sendMessage({
    threadId,
    text: "Check my browser",
    clientRequestId: crypto.randomUUID(),
  });

  const turnId = turn!.id;

  const running = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((store) => store.runningTurn(threadId))),
    (row) => row?.id === turnId,
  );

  expect(running?.id).toBe(turnId);

  return { threadId, turnId };
}

test("a legacy thread can use basic actions but cannot request the native desktop catalog", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities: [REMOTE_DESKTOP_CAPABILITY] } } });

  try {
    const { workerId, mac } = await addDesktop(gw, "mcp");
    const grant = { workerId, tool: AgentTool.DESKTOP };
    await gw.api.setAgentToolEnabled({ ...grant, enabled: true });
    await gw.api.setAgentToolEnabled({ ...grant, allowPhysicalInput: true });
    const scope = await start(gw, PermissionMode.FULL_AUTO);
    await expectThreadDesktop(gw, scope, mac, workerId, "legacy-source");

    // Bypass the source bridge with an active turn grant. The gateway must still reject the action.
    const forged = await gw.worker.callTool({
      ...scope,
      tool: "route_agent_desktop",
      args: { name: "use_desktop", arguments: { worker_id: workerId, operation: "catalog" } },
      expiresAt: new Date(Date.now() + 10_000),
    });

    expect(forged).toMatchObject({
      isError: true,
      resultJson: "",
      content: expect.stringContaining("thread computer"),
    });
    expect(automationCommands(mac)).toHaveLength(2);
  } finally {
    await gw.close();
  }
}, 20_000);

test("a worker without Desktop uses only a currently granted desktop and loses approval when access changes", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities } } });

  try {
    const { workerId, mac } = await addDesktop(gw, "legacy");
    const grant = (enabled: boolean) => gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled });
    const { threadId, turnId } = await start(gw, PermissionMode.FULL_AUTO);

    const request = {
      threadId,
      turnId,
      tool: "route_agent_desktop",
      args: { name: "use_desktop", arguments: { worker_id: workerId, operation: "snapshot", app: "Test Browser" } },
    };

    const invoke = (callId = crypto.randomUUID()) =>
      gw.worker.callTool({ ...request, callId, expiresAt: new Date(Date.now() + 10000) });

    expect(await invoke()).toMatchObject({ isError: true, content: expect.stringContaining("unavailable") });
    await grant(true);
    await expectThreadDesktop(gw, { threadId, turnId }, mac, workerId, "legacy-target");

    const sent = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    mac.handlers.set("runAgentTool", async (_command, reply) => {
      sent.resolve();
      await release.promise;
      reply(true, { agentTool: { operation: "snapshot", text: "private window" } });
    });
    const callId = crypto.randomUUID();
    const result = invoke(callId);
    await sent.promise;
    await grant(false);
    await grant(true);
    release.resolve();
    expect(await result).toMatchObject({
      isError: true,
      resultJson: "",
      content: expect.stringContaining("may have run"),
    });
    expect(await invoke(callId)).toMatchObject({ isError: true, resultJson: "" });
    const retry = invoke();
    const prompt = await desktopPrompt(gw, threadId);
    await gw.api.answerInteraction({ requestId: prompt.requestId, allow: false });
    expect(await retry).toMatchObject({ isError: true, resultJson: "" });
    expect(automationCommands(mac)).toHaveLength(3);
  } finally {
    await gw.close();
  }
}, 20000);

test("a Desktop approval cannot grant native privileges or survive a change in physical input", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities } } });

  try {
    const { workerId, mac } = await addDesktop(gw, "mcp");
    const grant = { workerId, tool: AgentTool.DESKTOP };
    await gw.api.setAgentToolEnabled({ ...grant, enabled: true });
    const scope = await start(gw, PermissionMode.FULL_AUTO);
    const name = "desktop_list_windows";
    const args = { app: "Test Browser" };
    const list = { operation: "mcp", name, arguments: args };

    const invoke = (input: JsonObject, callId = crypto.randomUUID()) =>
      gw.worker.callTool({
        ...scope,
        callId,
        tool: "route_agent_desktop",
        args: { name: "use_desktop", arguments: { worker_id: workerId, ...input } },
        expiresAt: new Date(Date.now() + 10_000),
      });

    mac.handlers.set("runAgentTool", (_command, reply) =>
      reply(true, { agentTool: { operation: "mcp", text: "Report window" } }),
    );
    const first = invoke(list);
    const approval = await desktopPrompt(gw, scope.threadId);
    await gw.api.answerInteraction({ requestId: approval.requestId, allow: true });
    expect((await first).resultJson).toContain("Report window");

    const invalid: JsonObject[] = [
      { ...list, allowPhysicalInput: true },
      { ...list, arguments: { ...args, session: "other" } },
      { ...list, arguments: { ...args, headed: true } },
      { ...list, name: "desktop_request_elevated_input", arguments: { window_id: "w-27" } },
      { ...list, name: "desktop_batch", arguments: { commands_json: "[]" } },
      { ...list, name: "desktop_session_end", arguments: { id: "other" } },
      { ...list, name: "desktop_sandbox_exec", arguments: {} },
      { ...list, name: "desktop_launch", arguments: { app: "../Editor" } },
      { ...list, name: "desktop_screenshot", arguments: { path: "window.png" } },
      { ...list, name: "other_tool", arguments: {} },
    ];

    for (const input of invalid)
      expect(await invoke(input), JSON.stringify(input)).toMatchObject({
        isError: true,
        resultJson: "",
        content: expect.stringMatching(/supported desktop/i),
      });

    // A forged request arriving directly at the target must also fail with a current revision.
    const revision = await desktopRevision(gw, workerId);
    const session = `remote-${scope.turnId}`;

    const desktopMcp = { name, argumentsJson: JSON.stringify(args) };
    const operation = { tool: AgentTool.DESKTOP, session, operation: "mcp", app: args.app, desktopMcp };
    const request = { workerId, expectedDesktopGrantRevision: revision, useDesktopMcp: true, operation };
    expect(await failure(gw.api.runAgentTool({ ...request, expectedDesktopGrantRevision: "" }))).toContain(
      "current Desktop grant",
    );
    expect(await failure(gw.api.runAgentTool({ ...request, useDesktopMcp: false }))).toContain("current Desktop grant");

    for (const flags of [{ allowPhysicalInput: true }, { allowLockedUse: true }, { grantRevision: revision }]) {
      const spoofed = { ...operation, desktopMcp: { ...desktopMcp, ...flags } };
      expect(await failure(gw.api.runAgentTool({ ...request, operation: spoofed }))).toContain(
        "Invalid Desktop call or permissions",
      );
    }

    expect(automationCommands(mac)).toMatchObject([
      {
        session,
        operation: "mcp",
        desktopMcp: { name, grantRevision: revision, allowPhysicalInput: false, allowLockedUse: false },
      },
    ]);

    let deliver: (() => void) | undefined;
    let activeId: string | undefined;
    mac.handlers.set("runAgentTool", (command, reply, commandId) => {
      if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Missing Desktop call");

      if (command.operation === "cancel-desktop") return reply(true);
      activeId = commandId;
      deliver = () => reply(true, { agentTool: { operation: "mcp", text: "private late result" } });
    });
    const id = crypto.randomUUID();
    const pending = invoke(list, id);

    try {
      expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
      await gw.api.setAgentToolEnabled({ ...grant, allowPhysicalInput: true });
      expect(activeId).toBeTruthy();
      expect(await eventually(async () => automationCommands(mac)[2], Boolean)).toMatchObject({
        operation: "cancel-desktop",
        session,
        target: activeId,
      });
      await gw.api.setAgentToolEnabled({ ...grant, allowPhysicalInput: false });
      expect(await desktopRevision(gw, workerId)).not.toBe(revision);
    } finally {
      deliver?.();
    }

    const result = await pending;
    expect(result).toMatchObject({ isError: true, resultJson: "" });
    expect(result.content).not.toContain("private late result");
    expect(await invoke(list, id)).toMatchObject({ isError: true, resultJson: "" });
    const retry = invoke(list);
    const fresh = await desktopPrompt(gw, scope.threadId);
    expect(fresh.requestId).not.toBe(approval.requestId);
    await gw.api.answerInteraction({ requestId: fresh.requestId, allow: false });
    expect(await retry).toMatchObject({ isError: true, resultJson: "" });
    expect(automationCommands(mac).map((action) => action.operation)).toEqual(["mcp", "mcp", "cancel-desktop"]);
  } finally {
    await gw.close();
  }
}, 20_000);

test("remote Desktop checks the originating worker and requests each action in Ask mode", async () => {
  const hello = { capabilities: [...capabilities, "agent_tools_v1"] };
  const gw = await startScriptedSqliteTestGateway({ worker: { hello } });

  try {
    const { workerId, mac: office } = await addDesktop(gw, "mcp");
    await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: true });
    await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, allowLockedUse: true });

    const discovery = async (permission: PermissionMode) => ({
      ...(await start(gw, permission)),
      tool: "route_agent_desktop",
      args: { name: "list_desktops", arguments: {} },
      expiresAt: new Date(Date.now() + 15000),
    });

    const readOnly = await discovery(PermissionMode.READ_ONLY);
    expect(await gw.worker.callTool(readOnly)).toMatchObject({ isError: true, resultJson: "" });
    const ask = await discovery(PermissionMode.ASK);
    expect(await office.callTool(ask)).toMatchObject({ isError: true, resultJson: "" });
    expect((await gw.worker.callTool(ask)).resultJson).toContain(workerId);
    office.handlers.set("runAgentTool", (_command, reply) =>
      reply(true, { agentTool: { operation: "mcp", text: "Edited" } }),
    );

    const edit = { ref_id: "@window:e2", value: "private event title" };

    const write = (name: string, input: JsonObject) =>
      gw.worker.callTool({
        ...ask,
        args: {
          name: "use_desktop",
          arguments: { worker_id: workerId, operation: "mcp", name, arguments: input },
        },
      });

    const first = write("desktop_set_value", edit);
    const once = await desktopPrompt(gw, ask.threadId);
    expect(parseJson(once.requestJson)).toMatchObject({
      input: { scope: "once", operation: "mcp", name: "desktop_set_value", target: edit.ref_id },
    });
    expect(once.requestJson).not.toContain(edit.value);
    expect(automationCommands(office)).toEqual([]);
    await gw.api.answerInteraction({ requestId: once.requestId, allow: true });
    expect((await first).resultJson).toContain("Edited");
    const second = write("desktop_set_value", edit);
    const next = await desktopPrompt(gw, ask.threadId);
    expect(next.requestId).not.toBe(once.requestId);
    await gw.api.answerInteraction({ requestId: next.requestId, allow: false });
    expect(await second).toMatchObject({ isError: true, resultJson: "" });
    const actions = automationCommands(office);
    expect(actions).toMatchObject([
      {
        operation: "mcp",
        session: `remote-${ask.turnId}`,
        desktopMcp: { name: "desktop_set_value", allowLockedUse: true, allowPhysicalInput: false },
      },
    ]);
    expect(parseJson(actions[0]!.desktopMcp!.argumentsJson)).toEqual(edit);

    await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, allowPhysicalInput: true });
    const click = { action: "click", app: "Test Browser", window_id: "w-27", ref_id: edit.ref_id };

    const approvedClick = async (diagnostic: string) => {
      office.handlers.set("runAgentTool", (_command, reply) =>
        reply(true, { agentTool: { operation: "mcp", desktopError: diagnostic } }),
      );

      const pending = write("desktop_background", click);
      const prompt = await desktopPrompt(gw, ask.threadId);
      await gw.api.answerInteraction({ requestId: prompt.requestId, allow: true });

      return pending;
    };

    expect(await approvedClick(desktopError.backgroundClick)).toMatchObject({
      isError: true,
      resultJson: "",
      content: desktopError.backgroundClick,
    });
    const rejected = await approvedClick(`${desktopError.backgroundClick} ${edit.value}`);
    expect(rejected).toMatchObject({ isError: true, resultJson: "", content: expect.stringContaining("may have run") });
    expect(JSON.stringify(rejected)).not.toContain(edit.value);
  } finally {
    await gw.close();
  }
}, 20000);
