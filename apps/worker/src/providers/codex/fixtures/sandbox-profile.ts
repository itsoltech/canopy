import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import { HttpMcp } from "../../../../../../tests/integration/fixtures/instance-mcp.ts";
import { decodeJsonObject, jsonObject, jsonString } from "../../json.ts";

const root = process.env["FIXTURE_ROOT"] ?? "";
const send = (value: JsonObject) => process.stdout.write(`${JSON.stringify(value)}\n`);
let openedThread = false;
let bridge: typeof HttpMcp.Type | undefined;

// Keep reading RPCs while the worker checks the effective policy for the MCP call.
async function requestShell(server: typeof HttpMcp.Type, id: JsonObject[string], turnId: string) {
  const params = { name: "thread_shell", arguments: { command: "pwd" } };

  const response = await fetch(server.url, {
    method: "POST",
    headers: { ...server.http_headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params }),
  });

  const reply = Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.Struct({
        isError: Schema.Boolean,
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
      }),
    }),
  )(await response.json());

  appendFileSync(join(root, "trace.jsonl"), JSON.stringify({ shell: reply.result.content[0]?.text }) + "\n");
  send({ id, result: { turnId } });
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (id === undefined) continue;
  const method = jsonString(request["method"]);
  const params = jsonObject(request["params"]) ?? {};
  const scenario = decodeJsonObject(JSON.parse(readFileSync(join(root, "scenario.json"), "utf8")));

  // Record the policy fields without the connector credentials attached to the same request.
  appendFileSync(
    join(root, "trace.jsonl"),
    `${JSON.stringify({
      method,
      approvalPolicy: params["approvalPolicy"],
      permissions: params["permissions"],
      sandbox: params["sandbox"],
      sandboxPolicy: params["sandboxPolicy"],
      definition: Object.entries(jsonObject(params["config"]) ?? {}).find(([key]) =>
        key.startsWith("permissions."),
      )?.[1],
    })}\n`,
  );
  let result: JsonObject = {};

  if (method === "initialize") result = { userAgent: `fixture/${scenario["version"] ?? "0.171.0"} (Linux)` };
  else if (method === "config/read")
    result = {
      config: scenario["config"] ?? {},
      layers: [
        ...(openedThread && scenario["inactiveProjectAfterStart"]
          ? [{ name: { type: "project" }, version: "1", disabledReason: "Untrusted project" }]
          : []),
        {
          name: { type: scenario["layer"] ?? "system", file: join(root, "system", "config.toml") },
          version: scenario["revision"] ?? "1",
        },
      ],
    };
  else if (method === "hooks/list")
    result = {
      data: [
        {
          cwd: Array.isArray(params["cwds"]) ? params["cwds"][0] : "",
          warnings: [],
          errors: [],
          hooks: scenario["hooks"] ?? [],
        },
      ],
    };
  else if (method === "configRequirements/read") result = { requirements: scenario["requirements"] ?? null };
  else if (method === "thread/start" || method === "thread/resume" || method === "thread/fork") {
    openedThread = true;

    if (scenario["shell"])
      bridge = Schema.decodeUnknownSync(Schema.Struct({ mcp_servers: Schema.Struct({ canopy_connectors: HttpMcp }) }))(
        params["config"],
      ).mcp_servers.canopy_connectors;

    if (method === "thread/resume" && scenario["emptyRollout"] === true) {
      send({ id, error: { code: -32600, message: "no rollout found for thread" } });
      continue;
    }

    const name = jsonString(params["permissions"]);
    const cwd = params["cwd"] ?? "";
    const definition = jsonObject(jsonObject(params["config"])?.[`permissions.${name}`]);
    result = {
      thread: {
        id: method === "thread/resume" ? (params["threadId"] ?? "") : crypto.randomUUID(),
        path: null,
        environments: [{ environmentId: scenario["environment"] ?? "local", cwd, runtimeWorkspaceRoots: [cwd] }],
      },
      cwd: params["cwd"] ?? "",
      approvalPolicy: scenario["approvalPolicy"] ?? params["approvalPolicy"] ?? null,
      activePermissionProfile:
        !name && !scenario["effectiveProfile"]
          ? null
          : {
              id: scenario["effectiveProfile"] ?? name,
              extends: definition?.["extends"] ?? null,
            },
      sandbox:
        params["sandbox"] === "read-only"
          ? { type: "readOnly", networkAccess: false }
          : {
              type: "workspaceWrite",
              writableRoots: [],
              excludeTmpdirEnvVar: false,
              excludeSlashTmp: false,
              networkAccess: jsonObject(definition?.["network"])?.["enabled"] ?? false,
            },
    };
  } else if (method === "mcpServerStatus/list")
    result = {
      data: [{ name: "canopy_connectors", runtimeStatus: "connected", tools: scenario["tools"] ?? {} }],
      nextCursor: null,
    };
  else if (method === "model/list") result = { data: [], nextCursor: null };
  else if (method === "turn/start") {
    const turn = { id: crypto.randomUUID(), status: "inProgress", items: [], error: null };
    result = { turn };

    if (scenario["shell"]) {
      const threadId = jsonString(params["threadId"]);

      if (scenario["wake"]) send({ method: "turn/started", params: { threadId, turn: { ...turn, id: "native" } } });
      send({ method: "turn/started", params: { threadId, turn } });
    }
  } else if (method === "turn/steer" && bridge) {
    void requestShell(bridge, id, jsonString(params["expectedTurnId"]));
    continue;
  }

  send({ id, result });
}
