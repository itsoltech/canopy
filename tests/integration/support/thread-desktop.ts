import { expect } from "bun:test";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentTool, type RunAgentTool } from "@canopy/contracts";
import { parseJson, parseObject } from "@canopy/domain/json";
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

function desktopActions(target: ScriptedWorker) {
  const actions: RunAgentTool[] = [];
  target.handlers.set("runAgentTool", (command, reply) => {
    if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Expected an automation command");
    const { operation, desktopMcp } = command;
    actions.push(command);
    const name = desktopMcp?.name ?? operation;

    if (name === "snapshot" || name === "desktop_snapshot")
      return reply(true, { agentTool: { operation, text: "Reports @window:e2" } });

    if (name === "click" || name === "desktop_click")
      return reply(true, { agentTool: { operation, text: "Reports selected" } });

    if (name === "desktop_tools")
      return reply(true, { agentTool: { operation, text: JSON.stringify({ name: "desktop_list_windows" }) } });

    if (name === "desktop_list_windows") return reply(true, { agentTool: { operation, text: "Reports window w-27" } });
    reply(false);
  });

  return actions;
}

export async function expectThreadDesktop(
  gw: ScriptedTestGateway,
  scope: { threadId: string; turnId: string },
  target: ScriptedWorker,
  worker_id: string,
  version: "legacy-source" | "legacy-target" | "mcp",
) {
  const turn = gw.worker.commands.find((c) => c.case === "startTurn" && c.value.turnId === scope.turnId);

  if (turn?.case !== "startTurn" || !turn.value.thread) throw new Error("Missing thread spec");
  const spec = turn.value.thread;
  expect(spec.localMcpTools).toEqual([]);
  expect(spec.remoteDesktopMcp).toBe(version !== "legacy-source");
  const created = target.created.length;
  const actions = desktopActions(target);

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
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["list_desktops", "use_desktop"]);
    const properties = tools[1]!.inputSchema.properties;
    const basic = ["snapshot", "screenshot", "click", "type", "fill", "press", "open", "close"];
    const operations = version === "legacy-source" ? basic : [...basic, "catalog", "mcp"];
    expect(properties?.["operation"]).toMatchObject({ enum: operations });
    expect(!!properties?.["name"]).toBe(spec.remoteDesktopMcp);
    expect(!!properties?.["arguments"]).toBe(spec.remoteDesktopMcp);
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
    const name = "desktop_list_windows";
    const args = { app: "Test Browser", timeout_ms: 1500 };

    const catalog = await client.callTool({
      name: "use_desktop",
      arguments: { worker_id, operation: "catalog", ...(spec.remoteDesktopMcp && { name }) },
    });

    const windows = await client.callTool({
      name: "use_desktop",
      arguments: { worker_id, operation: "mcp", name, arguments: args },
    });

    const session = `remote-${scope.turnId}`;
    const common = { session, tool: AgentTool.DESKTOP, app: "", windowId: "", target: "", value: "" };

    if (version === "legacy-target") {
      for (const result of [catalog, windows])
        expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/update/i) }] });
      expect(actions).toMatchObject([
        { ...common, operation: "snapshot", app: "Test Browser" },
        { ...common, operation: "click", target: "@window:e2" },
      ]);
      expect(actions.map((action) => action.desktopMcp)).toEqual([undefined, undefined]);
    } else {
      const grants = { allowPhysicalInput: true, allowLockedUse: false };

      const aliases = [
        { ...common, operation: "mcp", desktopMcp: { ...grants, name: "desktop_snapshot" } },
        { ...common, operation: "mcp", desktopMcp: { ...grants, name: "desktop_click" } },
      ];

      if (version === "legacy-source") {
        for (const result of [catalog, windows])
          expect(result).toMatchObject({
            isError: true,
            content: [{ text: expect.stringContaining("documented fields") }],
          });
        expect(actions).toMatchObject(aliases);
      } else {
        expect(catalog.content).toMatchObject([{ text: expect.stringContaining(name) }]);
        expect(windows.content).toMatchObject([{ text: expect.stringContaining("Reports window w-27") }]);
        expect(actions).toMatchObject([
          ...aliases,
          { ...common, operation: "catalog", desktopMcp: { ...grants, name: "desktop_tools" } },
          { ...common, operation: "mcp", desktopMcp: { ...grants, name } },
        ]);
      }

      expect(actions.map((action) => parseJson(action.desktopMcp!.argumentsJson))).toEqual([
        { app: "Test Browser", interactive_only: true },
        { ref_id: "@window:e2" },
        ...(version === "legacy-source" ? [] : [{ name }, args]),
      ]);
    }

    expect(target.created).toHaveLength(created);
  } finally {
    await client.close();
    await bridge?.close();
    target.handlers.delete("runAgentTool");
  }
}
