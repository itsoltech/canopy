#!/usr/bin/env bun
/** Offline app-server peer. The test acts as the MCP client admitted to the held turn. */
import { createInterface } from "node:readline";
import { Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "../../../apps/worker/src/providers/json.ts";
import { HttpMcp, httpTools } from "../fixtures/instance-mcp.ts";

if (process.argv.includes("--version")) {
  console.log("codex-cli 0.170.0");
  process.exit(0);
}

const decodeConfig = Schema.decodeUnknownSync(Schema.Struct({ mcp_servers: Schema.Record(Schema.String, HttpMcp) }));
const sessions = new Map<string, { device?: typeof HttpMcp.Type; connectors: string[] }>();
const send = (value: JsonObject) => process.stdout.write(`${JSON.stringify(value)}\n`);
const turn = (id: string, status: string) => ({ id, status, error: null, items: [] });

for await (const line of createInterface({ input: process.stdin })) {
  const rpc = decodeJsonObject(JSON.parse(line));
  const id = rpc["id"];
  const method = rpc["method"];
  const params = jsonObject(rpc["params"]) ?? {};
  const threadId = jsonString(params["threadId"]);

  if (id === undefined) continue;

  if (method === "initialize") send({ id, result: { userAgent: "remote-device-fixture" } });
  else if (method === "model/list") send({ id, result: { data: [], nextCursor: null } });
  else if (method === "thread/start" || method === "thread/resume") {
    const session = threadId || crypto.randomUUID();
    const servers = decodeConfig(params["config"]).mcp_servers;
    const device = servers["agent_device"];
    sessions.set(session, {
      ...(device && { device }),
      connectors: await httpTools(servers["canopy_connectors"]),
    });
    send({ id, result: { thread: { id: session, path: null } } });
  } else if (method === "mcpServerStatus/list") {
    const names = sessions.get(threadId)?.connectors ?? [];
    const tools = Object.fromEntries(names.map((name) => [name, { name }]));
    send({
      id,
      result: { data: [{ name: "canopy_connectors", runtimeStatus: "connected", tools }], nextCursor: null },
    });
  } else if (method === "thread/goal/get") send({ id, result: { goal: null } });
  else if (method === "turn/start") {
    const current = turn(crypto.randomUUID(), "inProgress");
    send({ id, result: { turn: current } });
    send({ method: "turn/started", params: { threadId, turn: current } });
    const input = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ text: Schema.String })))(params["input"]);
    const receiver = new URL(input[0]!.text);

    if (receiver.protocol !== "http:" || receiver.hostname !== "127.0.0.1")
      throw new Error("Expected the fixture's loopback receiver");
    await fetch(receiver, {
      method: "POST",
      body: JSON.stringify(sessions.get(threadId)?.device ?? null),
      redirect: "error",
    });
  } else if (method === "turn/interrupt") {
    send({ id, result: {} });
    send({ method: "turn/completed", params: { threadId, turn: turn(jsonString(params["turnId"]), "interrupted") } });
  } else send({ id, result: {} });
}
