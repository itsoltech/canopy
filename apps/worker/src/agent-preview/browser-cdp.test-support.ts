import type { JsonValue } from "@canopy/domain";
import { create } from "@bufbuild/protobuf";
import {
  AgentPreviewCommandSchema,
  AgentPreviewEventSchema,
  AgentTool,
  type AgentPreviewEvent,
  type AgentPreviewInput,
} from "@canopy/contracts";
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

export async function filteredSnapshot(tools: AgentTools, session: string) {
  await tools.report();
  const bridge = tools.localMcpServers([AgentTool.BROWSER], session)[0]?.configure?.({}).managed;

  const result = await bridge?.call(
    { name: "agent_browser_snapshot", arguments: {} },
    AbortSignal.timeout(2000),
    async () => {
      throw new Error("Unfiltered read");
    },
  );

  return result?.content;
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
