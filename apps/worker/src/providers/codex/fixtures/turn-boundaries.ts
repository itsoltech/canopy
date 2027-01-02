/** Scripted app-server: native wake-ups and old model events race turn/start's response. */
import { Schema } from "effect";
import { join } from "node:path";
import { HttpMcp, httpTools } from "../../../../../../tests/integration/fixtures/instance-mcp.ts";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "../../json.ts";

const send = (message: JsonObject) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method: string, params: JsonObject) => send({ method, params });
let ordinal = 0;
let previous = "";
let instructions = "";
let pendingEcho: JsonObject | undefined;
const nativeAnswer = Promise.withResolvers<JsonObject>();
const spawnAnswer = Promise.withResolvers<JsonObject>();
const listAnswer = Promise.withResolvers<JsonObject>();

const dynamicShellAnswers = new Map([
  ["thread_shell", Promise.withResolvers<JsonObject>()],
  ["ssh_shell", Promise.withResolvers<JsonObject>()],
]);

let agentBus = false;
let resumedBridge: typeof HttpMcp.Type | undefined;
let exitOnCatalogRead: (() => void) | undefined;
let wakeOnCatalogRead: string | undefined;

function turn(id: string, status = "inProgress"): JsonObject {
  return { id, status, items: [], error: null };
}

function message(threadId: string, turnId: string, text: string) {
  notify("item/completed", {
    threadId,
    turnId,
    item: { id: `answer-${turnId}`, type: "agentMessage", text, phase: "final_answer" },
  });
}

function spawn(threadId: string, turnId: string) {
  send({
    id: "spawn-request",
    method: "item/tool/call",
    params: {
      threadId,
      turnId,
      callId: "spawn-item",
      tool: "spawn_thread",
      arguments: { title: "Helper", prompt: "Check the turn" },
    },
  });
}

async function elicit(threadId: string, turnId: string, form: string) {
  send({
    id: "question-request",
    method: "mcpServer/elicitation/request",
    params: { threadId, turnId, serverName: "formats", ...decodeJsonObject(JSON.parse(form)) },
  });

  return JSON.stringify(await nativeAnswer.promise);
}

async function listAfterResume(threadId: string, turnId: string, bridge: typeof HttpMcp.Type) {
  send({
    id: "list-request",
    method: "item/tool/call",
    params: { threadId, turnId, callId: "list-item", tool: "list_threads", arguments: {} },
  });

  for (const params of [
    { name: "thread_shell", arguments: { command: "printf 'ready'\nfalse", reset: true, timeout_ms: 5000 } },
    {
      name: "ssh_shell",
      arguments: {
        action: "run",
        target: "ops@worker.example:2222",
        session_id: "fixture-session",
        expected_cwd: "/srv/app",
        command: "cat version.txt",
      },
    },
    { name: "start_thread", arguments: { title: "Helper", prompt: "Check the turn" } },
  ]) {
    const response = await fetch(bridge.url, {
      method: "POST",
      headers: { ...bridge.http_headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    });

    await response.text();
  }

  const reply = await listAnswer.promise;

  notify("turn/started", { threadId, turn: turn(turnId) });

  // Neither shell can be invoked via stale dynamic tools inherited by a fork.
  const answers: Record<string, JsonObject> = {};

  for (const [tool, answer] of dynamicShellAnswers) {
    send({
      id: tool,
      method: "item/tool/call",
      params: {
        threadId,
        turnId,
        callId: `stale-${tool}`,
        tool,
        arguments: tool === "ssh_shell" ? { action: "open", target: "ops@worker.example" } : { command: "pwd" },
      },
    });
    answers[tool] = await answer.promise;
  }

  message(threadId, turnId, JSON.stringify({ reply, ...answers }));
  notify("turn/completed", { threadId, turn: turn(turnId, "completed") });
}

function inputEcho(threadId: string, turnId: string, params: JsonObject, text: string) {
  return {
    threadId,
    turnId,
    item: {
      id: `input-${turnId}`,
      type: "userMessage",
      clientId: jsonString(params["clientUserMessageId"]) ?? "",
      content: [{ type: "text", text, text_elements: [] }],
    },
  };
}

async function start(id: JsonObject[string], params: JsonObject) {
  const threadId = jsonString(params["threadId"])!;
  const parts = params["input"];
  const text = Array.isArray(parts) ? parts.map((p) => jsonString(jsonObject(p)?.["text"]) ?? "").join("\n") : "";
  const turnId = `requested-${++ordinal}`;
  const early = text.startsWith("WAKE:") || text === "FAIL_START";

  if (early) {
    const wakeId = `wake-${ordinal}`;
    notify("turn/started", { threadId, turn: turn(wakeId) });

    if (text === "WAKE: Spawn a helper") {
      spawn(threadId, wakeId);
      void spawnAnswer.promise.then((reply) => {
        message(threadId, wakeId, JSON.stringify(reply));
        notify("turn/completed", { threadId, turn: turn(wakeId, "completed") });
      });
    } else {
      message(threadId, wakeId, "Landing page rebuilt (background report)");
      notify("turn/completed", { threadId, turn: turn(wakeId, "completed") });
    }

    // Force notification handling before the response, independently of process scheduling.
    await Bun.sleep(30);
  }

  if (text === "FAIL_START") {
    send({ id, error: { code: -32600, message: "fixture rejected admission" } });

    return;
  }

  if (!early) send({ id, result: { turn: turn(turnId) } });

  if (text === "LIMIT_BEFORE_START" || text === "LIMIT_AT_EXIT") {
    const error = { message: "Usage limit reached", codexErrorInfo: "usageLimitExceeded" };
    notify("error", { threadId, turnId, willRetry: false, error });
    exitOnCatalogRead = () => {
      if (text === "LIMIT_AT_EXIT") notify("turn/completed", { threadId, turn: { ...turn(turnId, "failed"), error } });
      process.stdout.end(() => process.exit(1));
    };

    return;
  }

  if (!resumedBridge) notify("turn/started", { threadId, turn: turn(turnId) });

  if (early) {
    await Bun.sleep(30);
    send({ id, result: { turn: turn(turnId) } });
  }

  if (previous) {
    message(threadId, previous, "Late summary from the previous turn");
    notify("turn/completed", { threadId, turn: turn(previous, "completed") });
  }

  const echo = inputEcho(threadId, turnId, params, text);

  if (resumedBridge || text.startsWith("Wait for a steer\n")) {
    pendingEcho = echo;

    if (!resumedBridge) notify("item/started", echo);

    return;
  }

  notify("item/completed", echo);

  let reply = text === "Continue" && instructions ? `Context: ${instructions}` : `Echo: ${text}`;

  if (text === "Ask for a format") {
    send({
      id: "question-request",
      method: "item/tool/requestUserInput",
      params: {
        threadId,
        turnId,
        itemId: "format-call",
        isBlocking: true,
        autoResolutionMs: null,
        questions: [
          {
            id: "format",
            header: "Format",
            question: "Which output format?",
            isOther: true,
            isSecret: false,
            options: [
              { label: "PNG", description: "Lossless image" },
              { label: "JPEG", description: "Smaller file" },
            ],
          },
        ],
      },
    });
    reply = JSON.stringify(await nativeAnswer.promise);
  }

  if (text === "Spawn a helper") reply = JSON.stringify(await spawnAnswer.promise);

  if (text.startsWith("Elicit ")) reply = await elicit(threadId, turnId, text.slice(7));

  if (text !== "Finish in rollout") message(threadId, turnId, reply);

  if (!previous)
    notify("item/started", {
      threadId,
      turnId,
      item: {
        id: "background-command",
        type: "commandExecution",
        command: "background process",
        cwd: "/repo",
        processId: "background-process",
        source: "unifiedExecStartup",
        status: "inProgress",
        commandActions: [],
        aggregatedOutput: "",
        exitCode: null,
        durationMs: null,
      },
    });

  if (text === "Finish in rollout") {
    previous = turnId;

    return;
  }

  notify("turn/completed", { threadId, turn: turn(turnId, "completed") });

  if (previous)
    notify("item/commandExecution/outputDelta", {
      threadId,
      turnId: previous,
      itemId: "background-command",
      delta: "still running",
    });
  previous = turnId;
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (id === undefined) continue;

  if (id === "question-request") {
    nativeAnswer.resolve(jsonObject(request["result"]) ?? {});
    continue;
  }

  if (id === "spawn-request") {
    spawnAnswer.resolve(jsonObject(request["result"]) ?? {});
    continue;
  }

  if (id === "list-request") {
    listAnswer.resolve(jsonObject(request["result"]) ?? {});
    continue;
  }

  const dynamicShell = dynamicShellAnswers.get(jsonString(id));

  if (dynamicShell) {
    dynamicShell.resolve(request);
    continue;
  }

  const params = jsonObject(request["params"]) ?? {};

  switch (request["method"]) {
    case "initialize":
      send({ id, result: { userAgent: "turn-boundary-fixture" } });
      break;
    case "config/read": {
      const file = join(process.env["CODEX_HOME"]!, "config.toml");
      send({ id, result: { config: {}, layers: [{ name: { type: "user", file } }] } });
      break;
    }

    case "configRequirements/read":
      send({ id, result: { requirements: null } });
      break;
    case "hooks/list": {
      const cwd = Array.isArray(params["cwds"]) ? params["cwds"][0] : "";
      send({ id, result: { data: [{ cwd, hooks: [], warnings: [], errors: [] }] } });
      break;
    }

    case "thread/start": {
      const desktop = jsonObject(jsonObject(params["config"])?.["mcp_servers"])?.["agent_desktop"];

      if (desktop) await httpTools(Schema.decodeUnknownSync(HttpMcp)(desktop));
      instructions = jsonString(params["developerInstructions"]) ?? "";
      agentBus =
        Array.isArray(params["dynamicTools"]) &&
        params["dynamicTools"].some((tool) => jsonObject(tool)?.["name"] === "spawn_thread");
      send({ id, result: { thread: { id: "fixture-thread", path: process.env["CANOPY_TEST_ROLLOUT"] ?? null } } });
      break;
    }

    case "thread/resume": {
      const cwd = jsonString(params["cwd"]);
      const environments = [{ environmentId: "local", cwd, runtimeWorkspaceRoots: [cwd] }];
      agentBus = params["threadId"] === "resumed-agent";

      if (agentBus)
        resumedBridge = Schema.decodeUnknownSync(
          Schema.Struct({ mcp_servers: Schema.Struct({ canopy_connectors: HttpMcp }) }),
        )(params["config"]).mcp_servers.canopy_connectors;
      instructions = jsonString(params["developerInstructions"]) ?? "";

      if (params["threadId"] === "missing-rollout") send({ id, error: { code: -32600, message: "no rollout found" } });
      else
        send({
          id,
          result: {
            thread: { id: params["threadId"] ?? "", path: null, environments },
            cwd,
            approvalPolicy: "on-request",
            activePermissionProfile: null,
            sandbox: { type: "readOnly", networkAccess: false },
          },
        });
      break;
    }

    case "thread/inject_items":
      send({ id, result: {} });
      break;
    case "model/list":
      if (wakeOnCatalogRead) {
        notify("turn/started", { threadId: wakeOnCatalogRead, turn: turn("goal") });
        wakeOnCatalogRead = undefined;
      }

      if (exitOnCatalogRead) exitOnCatalogRead();
      else send({ id, result: { data: [], nextCursor: null } });
      break;
    case "mcpServerStatus/list":
      send({
        id,
        result: {
          data: [
            {
              name: "canopy_connectors",
              runtimeStatus: "connected",
              tools: resumedBridge
                ? Object.fromEntries((await httpTools(resumedBridge)).map((name) => [name, {}]))
                : agentBus
                  ? { list_agents: {}, start_thread: {} }
                  : {},
            },
          ],
          nextCursor: null,
        },
      });
      break;
    case "thread/goal/set":
      wakeOnCatalogRead = jsonString(params["threadId"]);
      send({ id, result: {} });
      break;
    case "thread/goal/clear":
      notify("turn/completed", { threadId: jsonString(params["threadId"])!, turn: turn("goal", "completed") });
      send({ id, result: {} });
      break;
    case "turn/start":
      void start(id, params);
      break;
    case "turn/steer": {
      const turnId = jsonString(params["expectedTurnId"]) ?? "";

      if (pendingEcho) {
        const threadId = jsonString(params["threadId"]) ?? "";

        const steer = {
          threadId,
          turnId,
          item: {
            id: "steer-echo",
            type: "userMessage",
            clientId: jsonString(params["clientUserMessageId"]) ?? "",
            content: params["input"] ?? [],
          },
        };

        send({ id, result: { turnId } });
        notify("item/started", steer);
        notify("item/completed", pendingEcho);
        notify("item/completed", steer);

        if (resumedBridge) {
          void listAfterResume(threadId, turnId, resumedBridge);
          break;
        }

        notify("turn/completed", { threadId, turn: turn(turnId, "completed") });
        // The first steer completion failed in the journal. Both inputs are replayed after the turn.
        notify("item/started", pendingEcho);
        notify("item/completed", pendingEcho);
        notify("item/completed", steer);
        notify("item/completed", steer);
        notify("thread/status/changed", { threadId, status: { type: "idle" } });
        pendingEcho = undefined;
        break;
      }

      spawn(jsonString(params["threadId"]) ?? "", turnId);
      send({ id, result: { turnId } });
      break;
    }

    default:
      send({ id, result: {} });
  }
}
