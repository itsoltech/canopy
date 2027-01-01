import { join } from "node:path";
import { executable } from "../agent-tools/fixtures.test-support.ts";
import type { ServerWebSocket } from "bun";
import { readFileSync } from "node:fs";
import type { JsonValue } from "@canopy/domain";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  ThreadSpecSchema,
  AgentPreviewCommandSchema,
  AgentPreviewEventSchema,
  AgentTool,
  type AgentPreviewEvent,
  type AgentPreviewInput,
} from "@canopy/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { automationMcp } from "../providers/local-automation.ts";
import type { AgentTools } from "../agent-tools/index.ts";
import { AgentPreviews } from "./index.ts";
import { z } from "zod";

export function previewCdp() {
  let loaderId = "doc";
  let clear = true;
  let text = "";

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      return server.upgrade(request) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(socket, message) {
        const { id, method, params } = z
          .object({
            id: z.number(),
            method: z.string(),
            params: z.object({ worldName: z.string().optional(), contextId: z.number().optional() }),
          })
          .parse(JSON.parse(message.toString()));

        const responses = new Map<string, JsonValue>(
          Object.entries({
            "Target.getTargets": { targetInfos: [{ targetId: "t7", type: "page" }] },
            "Target.attachToTarget": { sessionId: "s7" },
            "Page.getFrameTree": { frameTree: { frame: { id: "t7", loaderId, url: "https://fixture.invalid/after" } } },
            "Page.createIsolatedWorld": {
              executionContextId: params.worldName?.startsWith("canopy-private-view-") ? 2 : 1,
            },
            "Runtime.evaluate": { result: params.contextId === 2 ? { objectId: "controls" } : { value: clear } },
            "Runtime.callFunctionOn": { result: { value: { text, controls: [] } } },
          }),
        );

        socket.send(JSON.stringify({ id, result: responses.get(method) ?? {} }));
      },
    },
  });

  return {
    url: `ws://127.0.0.1:${server.port}/devtools/browser/abc`,
    close: () => server.stop(true),
    navigate: () => {
      loaderId = "next";
    },
    page: (safe: boolean, report = "") => {
      clear = safe;
      text = report;
    },
  };
}

export async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;

  while (!check()) {
    if (Date.now() > deadline) throw new Error("Preview test timed out");
    await Bun.sleep(10);
  }
}

export async function filteredSnapshot(tools: AgentTools, session: string, browserMaskKey: Uint8Array) {
  await tools.report();
  const turn = crypto.randomUUID();

  const bridge = automationMcp(
    {
      localMcpServers: (list, thread) => tools.localMcpServers(list, thread),
      callTool: async (call, _signal, admitted) => {
        if (call.toolName !== "authorize_local_automation" || call.threadId !== session || call.turnId !== turn)
          throw new Error("Missing browser authorization");
        admitted?.(
          () => {},
          () => true,
        );

        return create(AgentToolResultSchema, { callId: call.callId, content: "allowed", browserMaskKey });
      },
    },
    create(ThreadSpecSchema, { threadId: session, localMcpTools: [AgentTool.BROWSER] }),
    () => turn,
  );

  const endpoint = bridge?.servers[0];

  if (!bridge || !endpoint) throw new Error("Missing browser bridge");
  const client = new Client({ name: "Browser restart fixture", version: "1" });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
    );
    const result = await client.callTool({ name: "agent_browser_snapshot" });

    if (JSON.stringify(result).includes(Buffer.from(browserMaskKey).toString("base64")))
      throw new Error("Mask key in MCP result");

    return result.content;
  } finally {
    await client.close();
    await bridge.close();
  }
}

export function browserLink(tools: AgentTools, threadId: string, maskKey?: Uint8Array) {
  const events: AgentPreviewEvent[] = [];

  const manager = new AgentPreviews({
    tools,
    send: (event) => {
      events.push(create(AgentPreviewEventSchema, event));
    },
  });

  const start = (previewId: string, browserHandoffId = "", showWindow = false) =>
    manager.accept(
      create(AgentPreviewCommandSchema, {
        kind: {
          case: "start",
          value: {
            previewId,
            threadId,
            scope: { tool: AgentTool.BROWSER },
            browserHandoffId,
            ...(browserHandoffId && maskKey && { browserMaskKey: maskKey }),
            agentToolDefaults: { browser: { showWindow } },
          },
        },
      }),
    );

  const send = (previewId: string, ...inputs: AgentPreviewInput[]) =>
    manager.accept(create(AgentPreviewCommandSchema, { kind: { case: "input", value: { previewId, inputs } } }));

  const event = (id: string, state: string) =>
    events.find((update) => update.previewId === id && update.state === state);

  const wait = async (id: string, state: string) => {
    await until(() => Boolean(event(id, state) || event(id, "error")));
    const update = event(id, state);

    if (!update) throw new Error(event(id, "error")?.detail ?? "Unexpected preview event");

    return update;
  };

  return {
    start,
    send,
    event,
    wait,
    events,
    close: () => manager.close(),
    [Symbol.asyncDispose]: () => manager.close(),
  };
}

export function previewStream(state: string, initialTabs: boolean) {
  const sockets = new Set<ServerWebSocket<undefined>>();
  const messages: string[] = [];
  const connections: URL[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) {
        connections.push(new URL(request.url));

        return;
      }

      return new Response("WebSocket required", { status: 400 });
    },
    websocket: {
      open(socket) {
        sockets.add(socket);
        const current = JSON.parse(readFileSync(state, "utf8"));
        socket.send(
          JSON.stringify({
            type: "status",
            connected: current.connected,
            viewportWidth: 512,
            viewportHeight: 256,
            engine: "chrome",
          }),
        );

        if (!current.connected || !initialTabs) return;
        socket.send(
          JSON.stringify({
            type: "tabs",
            tabs: [{ tabId: "t7", title: "Fixture", url: current.url || "https://fixture.invalid/", active: true }],
          }),
        );
      },
      message(_socket, message) {
        messages.push(message.toString());
      },
      close(socket) {
        sockets.delete(socket);
      },
    },
  });

  return { sockets, connections, messages, server };
}

export function previewCli(root: string, log: string, state: string, cdpUrl: string) {
  return executable(
    join(root, "browser-cli"),
    `
import { appendFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
if (process.argv.includes("mcp")) {
  process.argv[2] = ${JSON.stringify(join(root, "events"))};
  await import(${JSON.stringify(join(import.meta.dir, "../agent-tools-mcp/fixtures/server.ts"))});
} else {
if (process.argv.includes("doctor")) { console.log(JSON.stringify({ success: true, checks: [{ id: "launch.elapsed", status: "pass", message: "Ready" }] })); process.exit(0); }
if (process.argv.includes("cdp-url")) { console.log(JSON.stringify({success:true,data:{cdpUrl:${JSON.stringify(cdpUrl)}}})); process.exit(0); }
if (process.argv.includes("tab") && process.argv.includes("list")) { console.log(JSON.stringify({success:true,data:{tabs:[{targetId:"t7",active:true}]}})); process.exit(0); }
if (process.argv.includes("list")) { console.log(JSON.stringify({success:true,data:{sessions:[]}})); process.exit(0); }
const args = process.argv.slice(2).slice(5);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const path = ${JSON.stringify(state)};
const state = JSON.parse(readFileSync(path, "utf8"));
if (args[1] === "status") state.display = process.env.DISPLAY ?? "";
const gate = args[1] === "disable" ? state.releaseDisable : args[1] === "status" ? state.releaseStatus : undefined;
if (gate) while (!existsSync(gate)) await new Promise(resolve => setTimeout(resolve, 5));
if (args[0] === "open") { state.connected = true; state.url = args[1]; }
if (args[1] === "enable") state.enabled = true;
if (args[1] === "disable") state.enabled = false;
if (args[0] === "set" && args[1] === "viewport") { state.width = Number(args[2]); state.height = Number(args[3]); }
const data = args[0] === "eval" ? { result: { width: state.width, height: state.height } } : { ...state, port: state.enabled ? state.port : null };
if (args[1] === "status" && state.openAfterStatus) {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(["open", state.openAfterStatus]) + "\\n");
  state.connected = true;
  state.url = state.openAfterStatus;
  delete state.openAfterStatus;
}
writeFileSync(path, JSON.stringify(state));
console.log(JSON.stringify({ success: true, data }));
}
`,
  );
}
