import { expect } from "bun:test";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { parseObject } from "@canopy/domain/json";
import { desktopPermission } from "@canopy/client-state/permission-request";
import { GatewayStore } from "@canopy/gateway/store";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { automationMcp } from "../../../apps/worker/src/providers/local-automation.ts";
import { eventually, type ScriptedWorker, type ScriptedTestGateway } from "./gateway.ts";

export async function desktopPrompt(gw: ScriptedTestGateway, threadId: string) {
  const [prompt] = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId))),
    (pending) => pending.length > 0,
  );

  if (!prompt) throw new Error("Missing owner approval");
  expect(prompt.toolName).toBe("Remote desktop access");

  return prompt;
}

export async function expectThreadDesktop(
  gw: ScriptedTestGateway,
  scope: { threadId: string; turnId: string },
  target: ScriptedWorker,
  worker_id: string,
) {
  const turn = gw.worker.commands.find((c) => c.case === "startTurn" && c.value.turnId === scope.turnId);

  if (turn?.case !== "startTurn" || !turn.value.thread) throw new Error("Missing thread spec");
  const spec = turn.value.thread;
  expect(spec.localMcpTools).toEqual([]);
  const created = target.created.length;
  const actions: string[] = [];
  target.handlers.set("runAgentTool", (command, reply) => {
    if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Expected an automation command");
    const { operation, session } = command;
    actions.push(operation);

    if (session !== `remote-${scope.turnId}`) return reply(false);

    if (operation === "snapshot" && command.app === "Test Browser")
      return reply(true, { agentTool: { operation, text: "Reports @window:e2" } });

    if (operation === "click" && command.target === "@window:e2")
      return reply(true, { agentTool: { operation, text: "Reports selected" } });
    reply(false);
  });

  const bridge = automationMcp(
    {
      callTool: (call) =>
        gw.worker.callTool({
          threadId: call.threadId,
          turnId: call.turnId,
          callId: call.callId,
          tool: call.toolName,
          args: parseObject(call.argumentsJson),
          expiresAt: timestampDate(call.expiresAt!),
        }),
    },
    spec,
    () => scope.turnId,
  );

  const client = new Client({ name: "Canopy desktop fixture", version: "1" });

  try {
    const endpoint = bridge?.servers.find((s) => s.name === "agent_remote_desktop");

    if (!endpoint) throw new Error("Missing remote desktop MCP");
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
    );
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["list_desktops", "use_desktop"]);
    const desktops = await client.callTool({ name: "list_desktops" });
    expect(desktops.content).toMatchObject([{ type: "text", text: expect.stringContaining(worker_id) }]);
    expect(JSON.stringify(desktops.content)).not.toContain("revision");

    const pending = client.callTool({
      name: "use_desktop",
      arguments: { worker_id, operation: "snapshot", app: "Test Browser" },
    });

    const prompt = await desktopPrompt(gw, scope.threadId);
    expect(prompt.requestJson).toContain(worker_id);
    expect(desktopPermission(prompt)).toMatchObject({
      complete: true,
      title: "Allow desktop access for this turn?",
      scopes: false,
    });
    expect(actions).toEqual([]);
    await gw.api.answerInteraction({ requestId: prompt.requestId, allow: true });
    expect((await pending).content).toMatchObject([{ text: expect.stringContaining("Reports @window:e2") }]);

    const clicked = await client.callTool({
      name: "use_desktop",
      arguments: { worker_id, operation: "click", target: "@window:e2" },
    });

    expect(clicked.content).toMatchObject([{ text: expect.stringContaining("Reports selected") }]);
    expect(actions).toEqual(["snapshot", "click"]);
    expect(target.created).toHaveLength(created);
  } finally {
    await client.close();
    await bridge?.close();
    target.handlers.delete("runAgentTool");
  }
}
