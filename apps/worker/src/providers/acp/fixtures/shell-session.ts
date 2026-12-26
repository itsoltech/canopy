import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { decodeJsonObject, jsonString } from "../../json.ts";

const send = (frame: JsonObject) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");

const load = Schema.Struct({
  sessionId: Schema.String,
  mcpServers: Schema.Tuple([
    Schema.Struct({
      url: Schema.String,
      headers: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
    }),
  ]),
});

async function prompt(id: JsonObject[string], { sessionId, mcpServers: [bridge] }: typeof load.Type) {
  const replies: boolean[] = [];

  for (const params of [
    { name: "thread_shell", arguments: { command: "pwd" } },
    { name: "ssh_shell", arguments: { action: "status" } },
    { name: "list_threads", arguments: {} },
  ]) {
    const response = await fetch(bridge.url, {
      method: "POST",
      headers: {
        ...Object.fromEntries(bridge.headers.map(({ name, value }) => [name, value])),
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params }),
    });

    replies.push(
      Schema.decodeUnknownSync(Schema.Struct({ result: Schema.Struct({ isError: Schema.Boolean }) }))(
        await response.json(),
      ).result.isError,
    );
  }

  const update = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify(replies) } };
  send({ method: "session/update", params: { sessionId, update } });
  send({ id, result: { stopReason: "end_turn" } });
}

let session: typeof load.Type | undefined;

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];
  const method = jsonString(request["method"]);

  if (id === undefined) continue;

  if (method === "initialize")
    send({
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "qwen-code", version: "fixture" },
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } },
        _meta: { steering: { supported: true } },
      },
    });
  else if (method === "session/load") {
    session = Schema.decodeUnknownSync(load)(request["params"]);
    const { sessionId } = session;
    const currentValue = sessionId === "plan" ? "plan" : "default";
    const options = ["default", "plan"].map((value) => ({ name: value, value }));
    const configOptions = [{ id: "mode", type: "select", name: "Mode", currentValue, options }];
    send({ id, result: { sessionId, configOptions } });
  } else if (method === "session/prompt" && session) void prompt(id, session);
  else if (method === "_session/steering" && session) {
    const update = { sessionUpdate: "current_mode_update", currentModeId: "plan" };
    send({ method: "session/update", params: { sessionId: session.sessionId, update } });
    send({ id, result: { status: "injected" } });
  }
}
