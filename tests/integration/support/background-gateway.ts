import { expect } from "bun:test";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { AgentTool, type AgentToolsReportSchema, PermissionMode, Provider } from "@canopy/contracts";
import type { AutomationMcpOptions } from "../../../apps/worker/src/providers/local-automation.ts";
import { parseObject, str } from "@canopy/domain/json";
import { LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually } from "./gateway.ts";
import { startScriptedSqliteTestGateway } from "./gateway-sqlite.ts";

const tool = AgentTool.BROWSER;

/** No model or real account. The scripted turn exercises the actual gateway and worker authorization link. */
export async function backgroundGateway(registry: string) {
  const gw = await startScriptedSqliteTestGateway({
    cliLatest: {
      allowHttpForTests: true,
      sources: {
        "agent-browser": registry,
        "agent-desktop": registry,
        "agent-device": registry,
        claude: registry,
        codex: registry,
        grok: registry,
        antigravity: registry,
      },
    },
    worker: { hello: { capabilities: ["agent_tools_v1", LOCAL_AUTOMATION_COMPLETION_CAPABILITY] } },
  });

  const { worker, workerId, api } = gw;
  worker.holdTurns = true;

  try {
    const { project } = await api.createProject({ name: "Local background fixture" });

    if (!project) throw new Error("Missing project");
    const { workspace } = await api.createWorkspace({ projectId: project.id, workerId, rootPath: "/repo/background" });

    if (!workspace) throw new Error("Missing workspace");

    const { thread } = await api.createThread({
      projectId: project.id,
      workspaceId: workspace.id,
      provider: Provider.CODEX,
      permissionMode: PermissionMode.FULL_AUTO,
    });

    if (!thread) throw new Error("Missing thread");
    const threadId = thread.id;
    await worker.createdThread(threadId);
    let turnId = "";
    const calls: string[] = [];
    const refused: string[] = [];
    const enable = (enabled: boolean) => api.setAgentToolEnabled({ workerId, tool, enabled });

    const callTool: AutomationMcpOptions["callTool"] = async (call, signal, admitted) => {
      signal?.throwIfAborted();
      const { callId } = call;
      const args = parseObject(call.argumentsJson);
      const name = str(args["name"]);

      if (
        !turnId ||
        call.turnId !== turnId ||
        call.threadId !== threadId ||
        call.toolName !== "authorize_local_automation" ||
        args["tool"] !== tool ||
        !name ||
        parseObject(str(args["arguments"]))["session"] !== threadId
      )
        throw new Error("Unbound tool call");

      const response = await worker.callTool({
        threadId,
        turnId,
        callId,
        tool: call.toolName,
        args,
        expiresAt: new Date(Date.now() + 15_000),
      });

      if (response.isError) refused.push(name);
      else {
        if (response.content !== "allowed") throw new Error("Unexpected gateway response");
        calls.push(name);
        admitted?.(
          () => worker.link.send({ case: "localAutomationFinished", value: { callId } }),
          () => worker.started.has(turnId),
        );
      }

      return response;
    };

    return {
      threadId,
      callTool,
      turnId: () => turnId,
      calls,
      refused,
      enable,
      async start(report: MessageInitShape<typeof AgentToolsReportSchema>, showWindow: boolean) {
        const { user } = await api.getSettings({});

        if (!user) throw new Error("Missing test user");
        await api.updateUserSettings({
          expectedVersion: user.version,
          agentToolDefaults: { browser: { showWindow } },
        });
        worker.link.send({ case: "agentToolsReport", value: report });
        expect(
          await eventually(
            async () =>
              (await api.getOverview({})).workers
                .find((w) => w.id === workerId)
                ?.agentTools.some((item) => item.tool?.tool === tool && item.tool.ready),
            Boolean,
          ),
        ).toBe(true);
        await enable(true);

        const { turn } = await api.sendMessage({
          threadId,
          text: "Save the local fixture.",
          clientRequestId: crypto.randomUUID(),
        });

        if (!turn) throw new Error("Missing turn");
        turnId = turn.id;
        expect(await eventually(async () => worker.started.has(turnId), Boolean)).toBe(true);
        expect(
          await eventually(
            () => gw.runtime.runPromise(GatewayStore.use((store) => store.runningTurn(threadId))),
            (current) => current?.id === turnId,
          ),
        ).toMatchObject({ id: turnId });
      },
      spec() {
        const command = worker.commands.find((item) => item.case === "startTurn" && item.value.turnId === turnId);

        if (command?.case !== "startTurn") throw new Error("Missing startTurn");
        const spec = command.value.profiledThread?.thread ?? command.value.thread;

        if (!spec || spec.threadId !== threadId) throw new Error("Missing thread spec");
        expect(spec.localMcpTools).toContain(AgentTool.BROWSER);

        return spec;
      },
      close: () => gw.close(),
    };
  } catch (error) {
    await gw.close();
    throw error;
  }
}
