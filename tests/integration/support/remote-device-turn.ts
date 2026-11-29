import { expect } from "bun:test";
import { Schema } from "effect";
import { PermissionMode, Provider } from "@canopy/contracts";
import { objectOf, type JsonObject } from "@canopy/domain/json";
import { GatewayStore } from "@canopy/gateway/store";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { HttpMcp, httpTools } from "../fixtures/instance-mcp.ts";
import { eventually, type TestGateway } from "./gateway.ts";

export interface DeviceProject {
  projectId: string;
  workspaceId: string;
}

interface Admission {
  server?: typeof HttpMcp.Type | null;
}

export async function deviceTurn(gw: TestGateway, project: DeviceProject, permissionMode: PermissionMode) {
  const { thread } = await gw.api.createThread({
    ...project,
    permissionMode,
    provider: Provider.CODEX,
    title: "Device test",
  });

  const threadId = thread!.id;

  const ready = await eventually(
    () => gw.api.getThread({ threadId }),
    (r) => r.thread?.status === "idle",
  );

  expect(ready.thread?.status).toBe("idle");

  // The harness hands its actual per-thread MCP configuration to the test in memory. Keep its token out of files.
  const admission: Admission = {};
  const path = `/${crypto.randomUUID()}`;

  const receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== path)
        return new Response(null, { status: 404 });
      admission.server = Schema.decodeUnknownSync(Schema.NullOr(HttpMcp))(await request.json());

      return new Response();
    },
  });

  const running = () => gw.runtime.runPromise(GatewayStore.use((s) => s.runningTurn(threadId)));

  try {
    const { turn } = await gw.api.sendMessage({
      threadId,
      text: new URL(path, receiver.url).href,
      clientRequestId: crypto.randomUUID(),
    });

    const turnId = turn!.id;
    const current = await eventually(running, (row) => row?.id === turnId && admission.server !== undefined, 10_000);
    expect(current?.id).toBe(turnId);

    if (admission.server === undefined) throw new Error("The harness did not receive the turn");
    const server = admission.server;

    const call = async (name: string, args: JsonObject = {}, signal = AbortSignal.timeout(20_000)) => {
      if (!server) throw new Error("The harness has no Agent Device server");

      const response = await fetch(server.url, {
        method: "POST",
        signal,
        headers: { ...server.http_headers, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: crypto.randomUUID(),
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });

      expect(response.status).toBe(200);
      const rpc = objectOf(Schema.decodeUnknownSync(Schema.Json)(await response.json()));
      expect(rpc["error"]).toBeUndefined();

      return CallToolResultSchema.parse(rpc["result"]);
    };

    return {
      threadId,
      turnId,
      hasDevice: Boolean(server),
      call,
      tools: () => httpTools(server ?? undefined),
      async stop() {
        if (!(await running())) return;
        await gw.api.interruptThread({ threadId });
        expect(await eventually(running, (row) => !row)).toBeFalsy();
      },
    };
  } finally {
    await receiver.stop(true);
  }
}
