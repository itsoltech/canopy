import { expect, test } from "bun:test";
import { ItemStatus, Provider, type Item } from "@canopy/contracts";
import { parseObject, type JsonObject } from "@canopy/domain/json";
import { modelViewOf, type ModelView } from "@canopy/domain/model-view";
import { timelineViewOf, type TimelineView } from "@canopy/domain/timeline-view";
import { GatewayStore } from "@canopy/gateway/store";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { platformMcp } from "../../apps/worker/src/providers/mcp-bus.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

async function openTurn(gateway: ScriptedTestGateway) {
  const { api, workerId, worker } = gateway;
  worker.holdTurns = true;
  const projectId = (await api.createProject({ name: "Workspace previews" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;
  const threadId = (await api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;

  const turnId = (await api.sendMessage({ threadId, text: "Show the previews", clientRequestId: crypto.randomUUID() }))
    .turn!.id;

  const turns = await eventually(
    () => gateway.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId, [turnId]))),
    (rows) => rows[0]?.status === "running",
  );

  expect(turns[0]?.status).toBe("running");

  const bridge = platformMcp({
    threadId,
    turnId: () => turnId,
    depth: 0,
    callTool: (call) =>
      worker.callTool({
        callId: call.callId,
        threadId: call.threadId,
        turnId: call.turnId,
        tool: call.toolName,
        args: parseObject(call.argumentsJson),
      }),
    record: async (event) => worker.emit(threadId, event.turnId ?? "", event.body),
  });

  return { bridge, threadId };
}

test("show_model and show_timeline stream only confirmed views without reading workspace files", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  const client = new Client({ name: "Workspace previews", version: "1" });

  try {
    const { bridge, threadId } = await openTurn(gateway);
    const { worker, api } = gateway;
    const path = "./parts/Spacer A.3MF";

    const plan: ModelView = {
      path,
      mode: "cad",
      expected: { x: 16, z: 4 },
      checks: [{ label: "Bore", axis: "x", x: -8, y: 0, z: 2, expected: 6 }],
      tolerance: 0.05,
      refresh: true,
    };

    const camera: ModelView = { path, mode: "wire", azimuth: 60, elevation: -30, zoom: 2, lighting: false };

    const scene: ModelView = {
      path: "./models/robot.glb",
      mode: "weights",
      rig: true,
      select: "Forearm",
      focus: true,
      studio: true,
      animation: { clip: "Wave", playing: true, time: 0.2, speed: 0.5, loop: false },
    };

    const timeline: TimelineView = {
      path: "./out/Scene A.creative.json",
      frame: 4_294_967_296,
      end: 4_294_967_297,
      revision: "0123456789abcdef0123456789abcdef",
    };

    const completed: Item[] = [];

    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(bridge.server.url), {
          requestInit: { headers: Object.fromEntries(bridge.server.headers.map(({ name, value }) => [name, value])) },
        }),
      );
      const request = (args: JsonObject) => client.callTool({ name: "show_model", arguments: args });

      for await (const { change } of api.watchThread({ threadId }, { signal: AbortSignal.timeout(10_000) })) {
        if (change.case === "snapshot") {
          expect((await request(plan)).content).toEqual([{ type: "text", text: '{"updated":true}' }]);
          const rejected = await request({ path: "./../external.stl" });
          expect(rejected.isError).toBe(true);
          expect(rejected.content).toMatchObject([{ type: "text", text: expect.stringContaining("exact ./ path") }]);
          expect((await request(camera)).isError).toBe(false);
          expect((await request(scene)).isError).toBe(false);
          const preview = await client.callTool({ name: "show_timeline", arguments: timeline });
          expect(preview.content).toEqual([{ type: "text", text: '{"updated":true}' }]);

          const foreign = await client.callTool({
            name: "show_timeline",
            arguments: { ...timeline, thread_id: crypto.randomUUID() },
          });

          expect(foreign.isError).toBe(true);
          expect(foreign.content).toMatchObject([{ type: "text", text: expect.stringContaining("thread_id") }]);
        }

        if (change.case !== "event") continue;
        const body = change.value.event?.body;

        if (body?.case !== "itemStarted" && body?.case !== "itemCompleted") continue;
        const item = body.value.item;

        if (item?.content.case !== "agentBusCall") continue;

        if (body.case === "itemStarted") {
          expect(modelViewOf(item)).toBeUndefined();
          expect(timelineViewOf(item)).toBeUndefined();
        } else completed.push(item);

        if (completed.length === 6) break;
      }

      expect(completed.map((item) => modelViewOf(item) ?? timelineViewOf(item))).toEqual([
        plan,
        undefined,
        camera,
        scene,
        timeline,
        undefined,
      ]);
      expect(completed[1]?.status).toBe(ItemStatus.FAILED);
      expect(completed[5]?.status).toBe(ItemStatus.FAILED);
      expect(worker.commands.filter((command) => command.case === "readFile")).toEqual([]);
    } finally {
      await client.close().finally(bridge.close);
    }
  } finally {
    await gateway.close();
  }
}, 20_000);
