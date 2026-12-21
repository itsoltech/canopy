import { expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { desktopPrompt, expectThreadDesktop } from "./support/thread-desktop.ts";

async function addDesktop(gw: ScriptedTestGateway) {
  const { workerId, credential } = await gw.addWorker("Office Mac");

  const mac = await gw.connect(workerId, credential, "darwin", {
    hello: { capabilities: ["agent_tools_v1", "remote_desktop_v1"] },
  });

  mac.link.send({
    case: "agentToolsReport",
    value: { tools: [{ tool: AgentTool.DESKTOP, ready: true, installed: true, version: "1.3.1", screenshot: true }] },
  });
  expect(
    await eventually(
      async () => (await gw.api.getOverview({})).workers.find((w) => w.id === workerId)?.agentTools[0]?.tool?.ready,
      Boolean,
    ),
  ).toBe(true);

  return { workerId, mac };
}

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

test("a worker without Desktop uses only a currently granted desktop and loses approval when access changes", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities: ["remote_desktop_v1"] } } });

  try {
    const { workerId, mac } = await addDesktop(gw);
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
    await expectThreadDesktop(gw, { threadId, turnId }, mac, workerId);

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
    expect(mac.commands.filter((c) => c.case === "runAgentTool")).toHaveLength(3);
  } finally {
    await gw.close();
  }
}, 20000);

test("remote Desktop checks the originating worker and requests each action in Ask mode", async () => {
  const hello = { capabilities: ["remote_desktop_v1", "agent_tools_v1"] };
  const gw = await startScriptedSqliteTestGateway({ worker: { hello } });

  try {
    const { workerId, mac: office } = await addDesktop(gw);
    await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: true });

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
      reply(true, { agentTool: { operation: "snapshot", text: "Window" } }),
    );

    const read = () =>
      gw.worker.callTool({
        ...ask,
        args: { name: "use_desktop", arguments: { worker_id: workerId, operation: "snapshot", app: "Test Browser" } },
      });

    const first = read();
    const once = await desktopPrompt(gw, ask.threadId);
    expect(JSON.parse(once.requestJson)).toMatchObject({ input: { scope: "once" } });
    await gw.api.answerInteraction({ requestId: once.requestId, allow: true });
    expect((await first).resultJson).toContain("Window");
    const second = read();
    const next = await desktopPrompt(gw, ask.threadId);
    expect(next.requestId).not.toBe(once.requestId);
    await gw.api.answerInteraction({ requestId: next.requestId, allow: false });
    expect(await second).toMatchObject({ isError: true, resultJson: "" });
    expect(office.commands.filter((c) => c.case === "runAgentTool")).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 20000);
