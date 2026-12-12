/** Echo exact native items and request audio after each steer, including across a cold resume. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { HttpMcp, httpTools } from "../../../../../../tests/integration/fixtures/instance-mcp.ts";
import { decodeJsonObject, jsonObject } from "../../json.ts";

const send = (value: JsonObject) => process.stdout.write(`${JSON.stringify(value)}\n`);
const threadId = "media-thread";
let turnId = "";
let bridge: typeof HttpMcp.Type;
let tools: string[] = [];

async function listen() {
  const response = await fetch(bridge.url, {
    method: "POST",
    headers: { ...bridge.http_headers, "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "listen_audio", arguments: { path: "meeting.opus", start: 60, end: 120 } },
    }),
  });

  writeFileSync(join(process.env["CODEX_HOME"]!, `${turnId}.json`), await response.text());
}

const turn = (status: string) => ({ id: turnId, status, items: [], error: null });
const item = (content: JsonObject) => send({ method: "item/completed", params: { threadId, turnId, item: content } });

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (id === undefined) continue;
  const params = jsonObject(request["params"]) ?? {};

  if (id === "media-call") {
    item({
      id: `listen-${turnId}`,
      type: "dynamicToolCall",
      namespace: "canopy",
      tool: "listen_audio",
      status: "completed",
      ...jsonObject(request["result"]),
    });
    send({ method: "turn/completed", params: { threadId, turn: turn("completed") } });
    continue;
  }

  switch (request["method"]) {
    case "initialize":
      send({ id, result: { userAgent: "media-fixture" } });
      break;
    case "thread/start":
    case "thread/resume":
      bridge = Schema.decodeUnknownSync(
        Schema.Struct({
          mcp_servers: Schema.Struct({ canopy_connectors: HttpMcp }),
        }),
      )(params["config"]).mcp_servers.canopy_connectors;
      tools = await httpTools(bridge);

      if (request["method"] === "thread/resume")
        writeFileSync(join(process.env["CODEX_HOME"]!, "tools.json"), JSON.stringify(tools));
      send({ id, result: { model: "vision", thread: { id: threadId, path: null } } });
      break;
    case "mcpServerStatus/list":
      send({
        id,
        result: {
          data: [
            {
              name: "canopy_connectors",
              runtimeStatus: "connected",
              tools: Object.fromEntries(tools.map((name) => [name, { name }])),
            },
          ],
          nextCursor: null,
        },
      });
      break;
    case "model/list": {
      const first = !params["cursor"];
      const model = first ? "vision" : "sound";
      const inputModalities = first ? ["text", "image"] : ["text", "image", "audio"];

      send({
        id,
        result: {
          data: [{ model, isDefault: first, supportedReasoningEfforts: [], inputModalities }],
          nextCursor: first ? "second" : null,
        },
      });
      break;
    }

    case "turn/start":
    case "turn/steer": {
      const clientId = params["clientUserMessageId"]!;

      if (request["method"] === "turn/start") {
        turnId = crypto.randomUUID();
        send({ id, result: { turn: turn("inProgress") } });
        send({ method: "turn/started", params: { threadId, turn: turn("inProgress") } });
      } else send({ id, result: { turnId } });

      item({ type: "userMessage", id: clientId, clientId, content: params["input"]! });

      if (request["method"] === "turn/steer") {
        await listen();
        // Codex can also retain the original dynamic tool from before the MCP migration.
        send({
          id: "media-call",
          method: "item/tool/call",
          params: {
            threadId,
            turnId,
            callId: `listen-${turnId}`,
            namespace: "canopy",
            tool: "listen_audio",
            arguments: { path: "sound.wav" },
          },
        });
      }

      break;
    }

    default:
      send({ id, result: {} });
  }
}
