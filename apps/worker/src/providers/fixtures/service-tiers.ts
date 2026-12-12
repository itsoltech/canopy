#!/usr/bin/env bun
/** Scripted provider transport: tiers are visible at the native process boundary. */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { Match, Schema } from "effect";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "../json.ts";
import { HttpMcp, httpTools } from "../../../../../tests/integration/fixtures/instance-mcp.ts";

const trace = process.env["TIER_TRACE"]!;
const send = (message: JsonObject) => process.stdout.write(`${JSON.stringify(message)}\n`);
const record = (message: JsonObject) => appendFileSync(trace, `${JSON.stringify({ ...message, pid: process.pid })}\n`);

const tiers = [
  { id: "fast", name: "Fast", description: "Fast tier" },
  { id: "ultrafast", name: "Ultra fast", description: "Ultra tier" },
];

const codexModel = {
  id: "fixture",
  model: "fixture",
  displayName: "Fixture",
  description: "",
  hidden: false,
  isDefault: true,
  supportedReasoningEfforts: [],
  defaultReasoningEffort: "medium",
  additionalSpeedTiers: ["invented"],
  serviceTiers: process.env["TIER_DISABLED"] ? [] : tiers,
};

async function codex() {
  const inspection = Boolean(process.env["TIER_ADVISOR_INSPECT"]);
  const catalogs = new Map<string, string[]>();

  for await (const line of createInterface({ input: process.stdin })) {
    const request = decodeJsonObject(JSON.parse(line));
    const id = request["id"];

    if (id === undefined) continue;
    const params = jsonObject(request["params"]) ?? {};
    const method = jsonString(request["method"]) ?? "";
    record({ method, params });

    if (method === "initialize") {
      send({ id, result: { userAgent: "tier-fixture/0.177.3 (test)" } });
    } else if (inspection && method === "config/read") {
      send({
        id,
        result: {
          config: {},
          layers: [
            { name: { type: "user", file: join(process.env["CODEX_HOME"]!, "config.toml") }, version: "1", config: {} },
          ],
        },
      });
    } else if (inspection && method === "configRequirements/read") {
      send({ id, result: { requirements: null } });
    } else if (inspection && method === "hooks/list") {
      send({
        id,
        result: {
          data: (Array.isArray(params["cwds"]) ? params["cwds"] : []).map((cwd) => ({
            cwd,
            hooks: [],
            warnings: [],
            errors: [],
          })),
        },
      });
    } else if (method === "model/list") {
      send({ id, result: { data: [codexModel], nextCursor: null } });
    } else if (["thread/start", "thread/fork", "thread/resume"].includes(method)) {
      const threadId = method === "thread/resume" ? jsonString(params["threadId"]) : crypto.randomUUID();
      const servers = jsonObject(jsonObject(params["config"])?.["mcp_servers"]);
      const bridge = Schema.decodeUnknownSync(Schema.optional(HttpMcp))(servers?.["canopy_connectors"]);
      catalogs.set(threadId, await httpTools(bridge));
      send({
        id,
        result: {
          ...(inspection && {
            cwd: params["cwd"] ?? "",
            approvalPolicy: params["approvalPolicy"] ?? "on-request",
            activePermissionProfile: null,
            sandbox: { type: "readOnly", networkAccess: false },
          }),
          thread: {
            id: threadId,
            path: null,
            ...(inspection && {
              environments: [
                { environmentId: "local", cwd: params["cwd"] ?? "", runtimeWorkspaceRoots: [params["cwd"] ?? ""] },
              ],
            }),
          },
        },
      });
    } else if (method === "mcpServerStatus/list") {
      const names = catalogs.get(jsonString(params["threadId"])) ?? [];
      const tools = Object.fromEntries(names.map((name) => [name, { name }]));
      send({
        id,
        result: {
          data: [{ name: "canopy_connectors", runtimeStatus: "connected", tools }],
          nextCursor: null,
        },
      });
    } else if (method === "thread/goal/set") {
      const turn = { id: crypto.randomUUID(), status: "inProgress", items: [], error: null };
      send({ id, result: {} });
      send({ method: "turn/started", params: { threadId: params["threadId"] ?? "", turn } });
    } else if (method === "turn/start") {
      const turn = { id: crypto.randomUUID(), status: "inProgress", items: [], error: null };
      send({ method: "turn/started", params: { threadId: params["threadId"] ?? "", turn } });
      send({
        method: "rawResponse/completed",
        params: {
          threadId: params["threadId"] ?? "",
          turnId: turn.id,
          responseId: crypto.randomUUID(),
          usage: {
            inputTokens: 1,
            outputTokens: 1,
            cachedInputTokens: 0,
            cacheWriteInputTokens: 0,
            reasoningOutputTokens: 0,
            totalTokens: 2,
          },
          usageMetadata: { amount: "42", metadata: null },
        },
      });

      // Keep adapter-test turns running; bot probes complete without model inference.
      if (process.env["TIER_BOT_COMPLETE"])
        send({
          method: "turn/completed",
          params: { threadId: params["threadId"] ?? "", turn: { ...turn, status: "completed" } },
        });
      // Exercise the runtime admission buffer: usage arrives before the RPC can bind this native turn.
      await Bun.sleep(10);
      send({ id, result: { turn } });
    } else send({ id, result: {} });
  }
}

function argument(name: string) {
  const index = process.argv.indexOf(name);

  return index >= 0
    ? process.argv[index + 1]
    : process.argv.find((v) => v.startsWith(`${name}=`))?.slice(name.length + 1);
}

function claudeResult(message: JsonObject): string {
  const prompt = JSON.stringify(message["message"]);

  if (!prompt?.includes("Give the main agent a concise, evidence-based second opinion.")) return "Done";

  if (process.env["TIER_ADVISOR_INSPECT"]) {
    if (!prompt.includes("Inspection evidence")) return JSON.stringify({ inspect: { read: "src/file.ts" } });

    if (prompt.includes("verifiedSourceSentinel")) return JSON.stringify({ severity: "none", advice: "" });

    return JSON.stringify({ severity: "blocker", advice: "The requested source evidence is missing." });
  }

  return JSON.stringify({ severity: "concern", advice: "Done" });
}

async function claude() {
  const source = argument("--settings");

  const settings = source
    ? decodeJsonObject(JSON.parse(source.startsWith("{") ? source : readFileSync(source, "utf8")))
    : {};

  let fast = settings["fastMode"] === true;
  const session = argument("--resume") ?? argument("--session-id") ?? crypto.randomUUID();
  const home = process.env["CLAUDE_CONFIG_DIR"]!;
  const folder = join(home, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(folder, { recursive: true });
  record({ method: "spawn", settings, resume: argument("--resume") ?? "", session });

  for await (const line of createInterface({ input: process.stdin })) {
    const message = decodeJsonObject(JSON.parse(line));

    if (message["type"] === "control_request") {
      const request = jsonObject(message["request"]) ?? {};
      const method = jsonString(request["subtype"]) ?? "";
      record({ method, request });

      if (method === "apply_flag_settings") fast = jsonObject(request["settings"])?.["fastMode"] === true;
      const reason = process.env["TIER_DISABLED"];

      const response = Match.value(method).pipe(
        Match.when("initialize", () => ({
          commands: [],
          agents: [],
          account: {},
          output_style: "default",
          available_output_styles: [],
          models: [
            { value: "default", displayName: "Default", description: "", supportsFastMode: true },
            { value: "small", displayName: "Small", description: "", supportsFastMode: false },
            { value: "fixture", displayName: "Fixture", description: "", supportsFastMode: true },
          ],
          fast_mode_state: fast && !reason ? "on" : "off",
          ...(reason && { fast_mode_disabled_reason: reason }),
        })),
        Match.when("mcp_set_servers", () => ({ added: [], removed: [], errors: {} })),
        Match.when("mcp_status", () => ({ mcpServers: [{ name: "canopy", status: "connected", tools: [] }] })),
        Match.orElse(() => ({})),
      );

      send({
        type: "control_response",
        response: { subtype: "success", request_id: message["request_id"] ?? "", response },
      });
    } else if (message["type"] === "user") {
      record({
        method: "prompt",
        fast,
        session,
        effort: argument("--effort") ?? "",
        ...(process.env["TIER_TRACE_PROMPT"] && { input: message["message"] }),
      });

      const user = {
        type: "user",
        uuid: crypto.randomUUID(),
        sessionId: session,
        cwd: process.cwd(),
        timestamp: new Date().toISOString(),
        parentUuid: null,
        isSidechain: false,
        message: message["message"],
      };

      appendFileSync(join(folder, `${session}.jsonl`), `${JSON.stringify(user)}\n`);
      send({
        type: "system",
        subtype: "init",
        session_id: session,
        uuid: crypto.randomUUID(),
        tools: [],
        model: "fixture",
        cwd: process.cwd(),
      });
      send({
        type: "system",
        subtype: "task_started",
        session_id: session,
        uuid: crypto.randomUUID(),
        task_id: "background",
        tool_use_id: "background-tool",
        description: "Keep process alive",
        is_backgrounded: true,
        task_type: "local_bash",
      });
      send({
        type: "result",
        subtype: "success",
        session_id: session,
        uuid: crypto.randomUUID(),
        is_error: false,
        duration_ms: 1,
        duration_api_ms: 1,
        num_turns: 1,
        result: claudeResult(message),
        total_cost_usd: 0,
        usage: { input_tokens: 1, output_tokens: 1 },
        modelUsage: {},
        model_usage_since_last_result: {
          fixture: {
            inputTokens: 1,
            outputTokens: 1,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            costUSD: 0,
          },
        },
        permission_denials: [],
        stop_reason: "end_turn",
      });
    }
  }
}

if (process.argv.includes("debug")) console.log(JSON.stringify({ models: [] }));
else if (process.argv.includes("--codex") || process.argv.includes("app-server")) await codex();
else await claude();
