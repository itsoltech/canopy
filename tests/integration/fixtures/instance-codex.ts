#!/usr/bin/env bun
/** Codex wire fixture with real durable session files and independently releasable turns. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { recordInput, recordProbe, releaseProbe, type InputRecord } from "./instance-probe.ts";
import { codexBotReply } from "./bot-reply.ts";
import { botFailure, botTool, codexBotConfig } from "./bot-probe.ts";
import { decodeJsonObject, jsonObject } from "../../../apps/worker/src/providers/json.ts";
import { HttpMcp, httpTools } from "./instance-mcp.ts";
import { Match, Schema } from "effect";
import { turnError } from "../../../apps/worker/src/providers/codex/fixtures/provider-errors.ts";
import { codexLimits, completeLedgerCommand, usageProbe } from "./provider-usage.ts";
import { instanceCodexGoals } from "./instance-codex-goals.ts";
import { instanceCodexLogin } from "./instance-codex-login.ts";
import { instanceCodexVoice, nextVoiceQuestion } from "./instance-codex-voice.ts";
import { startUpdateBackgroundJobs } from "./instance-codex-update-background.ts";

let usagePercent = 20;
const quotaFixture = process.env["CODEX_QUOTA_FIXTURE"] === "1";

if (process.argv.includes("--version")) {
  console.log("codex-cli 0.164.0");
  process.exit();
}

if (process.argv[2] === "debug" && process.argv[3] === "models") {
  // The raw catalog entry carries local tools; the bot catalog must keep only its limits.
  const entry = {
    slug: "fixture-model",
    context_window: 64_000,
    auto_compact_token_limit: 48_000,
    truncation_policy: { mode: "tokens", limit: 12_000 },
    shell_type: "unified_exec",
    tool_mode: "code_mode_only",
    experimental_supported_tools: ["clock"],
  };

  console.log(JSON.stringify({ models: [entry] }));
  process.exit();
}

const home = process.env["CODEX_HOME"]!;

mkdirSync(join(home, "sessions"), { recursive: true });

recordProbe("codex", "spawn");

const providers = new Map<string, string>();
const ephemeral = new Set<string>();

// App-server checks both routes at turn admission, beyond accepting modelProvider on start/resume.
const currentProvider =
  process.argv.flatMap((arg) => /^model_provider="([a-z0-9_-]+)"$/.exec(arg)?.[1] ?? []).at(-1) ?? "openai";

const ephemeralAuth = process.argv.includes('cli_auth_credentials_store="ephemeral"');

const botServers = new Map<string, ReturnType<typeof codexBotConfig>>();
const instructions = new Map<string, string>();
const catalogs = new Map<string, string[]>();

const workspaces = new Map<string, { cwd: string; server: typeof HttpMcp.Type | undefined }>();
const interrupted = new Set<string>();
const send = (message: JsonObject) => process.stdout.write(JSON.stringify(message) + "\n");
const notify = (method: string, params: JsonObject) => send({ method, params });
const login = instanceCodexLogin(home, send);
const goals = instanceCodexGoals(home, send, notify);

async function turn(
  id: number,
  params: {
    threadId: string;
    cwd?: string;
    approvalPolicy?: string;
    sandboxPolicy?: { type: string };
    input: { type: string; text?: string; path?: string }[];
    additionalContext?: InputRecord["additionalContext"];
  },
): Promise<void> {
  recordInput(
    "codex",
    params.input.map((i) => ({ type: i.type, text: i.text, image: i.path?.split("/").pop() })),
    { cwd: params.cwd ?? workspaces.get(params.threadId)?.cwd, additionalContext: params.additionalContext },
  );
  const turnId = crypto.randomUUID();
  const threadId = params.threadId;
  const text = params.input.map((i) => i.text ?? "").join("\n");

  if (providers.get(threadId) !== currentProvider || text === "FAIL:provider-switch") {
    send({
      id,
      error: {
        code: -32600,
        message: `This chat uses ${providers.get(threadId)}, but your current provider is ${text === "FAIL:provider-switch" ? "other" : currentProvider}. Switch to ${providers.get(threadId)} to continue.`,
      },
    });

    return;
  }

  if (login && !(await login.authorizeTurn(text))) {
    send({ id, error: { code: -32000, message: "Missing matching isolated login" } });

    return;
  }

  send({ id, result: { turn: { id: turnId, status: "inProgress", items: [], error: null } } });
  notify("turn/started", { threadId, turn: { id: turnId, status: "inProgress", items: [], error: null } });

  goals.charge(threadId, turnId, text);
  const limitText = existsSync(join(home, "quota-exhausted")) ? "LIMIT:reached" : usageProbe(text);

  if (limitText) {
    const reached = limitText === "LIMIT:reached" || limitText === "LIMIT:after-ledger";
    usagePercent = reached ? 100 : 92;

    if (limitText === "LIMIT:read") usagePercent = 75;
    else notify("account/rateLimits/updated", { rateLimits: codexLimits(usagePercent) });

    if (reached) {
      if (limitText === "LIMIT:after-ledger")
        completeLedgerCommand(params.cwd ?? workspaces.get(threadId)!.cwd, threadId, turnId, notify);
      notify("turn/completed", {
        threadId,
        turn: {
          id: turnId,
          status: "failed",
          items: [],
          error: {
            message: "Weekly usage limit reached",
            codexErrorInfo: "usageLimitExceeded",
            additionalDetails: null,
          },
        },
      });

      return;
    }
  }

  recordProbe("codex", "turn", threadId, providers.get(threadId), catalogs.get(threadId));

  if (text.split("\n\nCurrent input:\n").at(-1)?.includes("STOP_REPLY"))
    notify("item/agentMessage/delta", { threadId, turnId, itemId: `answer-${turnId}`, delta: "Partial reply" });
  await releaseProbe(text);

  if (interrupted.delete(turnId)) return;
  const rejectedAudio = join(home, "sessions", `${threadId}.audio-limit`);

  if (text.startsWith("FAIL:audio-limit")) {
    notify("item/completed", {
      threadId,
      turnId,
      item: {
        id: `listen-${turnId}`,
        type: "mcpToolCall",
        server: "studio",
        tool: "extract_clip",
        arguments: { path: "vocals.wav", start: 5, end: 15 },
        status: "completed",
        result: {
          content: [
            { type: "text", text: "Vocal excerpt" },
            { type: "audio", mimeType: "audio/wav", data: "UklGRkZJWFQ=" },
          ],
        },
        error: null,
      },
    });
    writeFileSync(rejectedAudio, "");
  }

  // Resuming this session submits the same rejected tool output, even for text-only inputs.
  const audioLimit = existsSync(rejectedAudio);

  if (audioLimit || text === "FAIL:bad-request") {
    const message = audioLimit
      ? "The combined audio input is too large. Please shorten the recordings or send fewer recordings together."
      : "This request contains an invalid parameter.";

    notify("turn/completed", {
      threadId,
      turn: { id: turnId, status: "failed", items: [], error: { message, codexErrorInfo: "badRequest" } },
    });

    return;
  }

  const generated = process.env["FIXTURE_GENERATION_RESPONSE"];

  if (generated && ephemeral.has(threadId)) {
    notify("item/completed", {
      threadId,
      turnId,
      item: { id: `answer-${turnId}`, type: "agentMessage", text: generated },
    });
    notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });

    return;
  }

  const failure = process.env["BOT_TRACE"] ? botFailure(text) : undefined;

  if (failure) {
    if (text.includes("FAIL:exit")) process.exit(7);
    notify("turn/completed", {
      threadId,
      turn: {
        id: turnId,
        status: "failed",
        items: [],
        error: { message: failure.message, codexErrorInfo: failure.codex, additionalDetails: null },
      },
    });

    return;
  }

  const failureMarker = join(home, "bot-failed-once");

  if (process.env["BOT_TRACE"] && text.includes("FAIL_ONCE") && !existsSync(failureMarker)) {
    writeFileSync(failureMarker, "failed");
    notify("turn/completed", {
      threadId,
      turn: {
        id: turnId,
        status: "failed",
        items: [],
        error: { message: "fixture failure", codexErrorInfo: "usageLimitExceeded", additionalDetails: null },
      },
    });

    return;
  }

  if (process.env["BOT_TRACE"] || text.startsWith("[canopy] Owner shell command result")) {
    if (process.env["BOT_TRACE"]) writeFileSync(join(home, "bot-input.txt"), text);
    const server = botServers.get(threadId);

    // Codex defaults unannotated MCP tools to Auto: they need approval, which Never refuses.
    if (
      (text.includes("TOOL:") && server?.default_tools_approval_mode !== "approve") ||
      text.includes("FAIL:MCP_POLICY")
    ) {
      notify("item/completed", {
        threadId,
        turnId,
        item: {
          id: `tool-${turnId}`,
          type: "mcpToolCall",
          server: "canopy",
          tool: "create_bot",
          status: "failed",
          arguments: {},
          result: null,
          error: { message: "MCP tool call requires approval, but approval policy is never" },
        },
      });
      notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });

      return;
    }

    await codexBotReply(text, threadId, turnId, notify, () => botTool(text, server, instructions.get(threadId)));
  } else if (text.includes("TOOL:switch_worktree") || text.includes("REPORT_THREAD_CWD")) {
    const workspace = workspaces.get(threadId);

    const answer = text.includes("TOOL:switch_worktree")
      ? await botTool(text, workspace?.server)
      : JSON.stringify({
          cwd: params.cwd ?? workspace?.cwd,
          approval: params.approvalPolicy,
          sandbox: params.sandboxPolicy?.type,
        });

    notify("item/completed", {
      threadId,
      turnId,
      item: { id: `answer-${turnId}`, type: "agentMessage", text: answer },
    });
  }

  recordProbe("codex", "finish", threadId, providers.get(threadId));

  if (text === "FIXTURE_WORKER_UPDATE") {
    await startUpdateBackgroundJobs(threadId, turnId, params.cwd ?? workspaces.get(threadId)!.cwd, notify);
  } else if (text.includes("BACKGROUND")) {
    const command = {
      type: "commandExecution",
      id: `exec-${turnId}`,
      command: "fixture background",
      cwd: process.cwd(),
      processId: turnId,
      source: "unifiedExecStartup",
      status: "inProgress",
      commandActions: [],
      aggregatedOutput: "",
      exitCode: null,
      durationMs: null,
    };

    notify("item/started", { threadId, turnId, item: command });
    notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });
    await releaseProbe("HOLD:background");
    notify("item/completed", { threadId, turnId, item: { ...command, status: "completed", exitCode: 0 } });
  } else {
    if (text.includes("HOLD:provider-warnings"))
      notify("item/completed", {
        threadId,
        turnId,
        item: { id: `answer-${turnId}`, type: "agentMessage", text: "Finished successfully", phase: "final_answer" },
      });
    notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);

  if (request.id === undefined) continue;
  const { id, params } = request;

  if (id === "voice-platform-question") {
    recordInput("codex", [{ type: "platform_reply", text: request.result.contentItems[0].text }]);
    continue;
  }

  if (id === "voice-question") {
    nextVoiceQuestion(send);
    recordInput("codex", [{ type: "voice_reply", text: JSON.stringify(request.result) }]);
    continue;
  }

  if (login?.handle(id, request.method, request.result ?? params ?? {})) continue;

  if (goals.handle(id, request.method, params)) continue;

  if (request.method === "initialize") {
    const version = process.env["PROFILE_PROBE"] === "voice-0.173" ? "0.173.0" : "0.177.4";
    send({ id, result: { userAgent: `canopy-worker/${version} (Linux)` } });
  } else if (
    request.method === "thread/realtime/start" ||
    request.method === "thread/realtime/stop" ||
    request.method === "thread/realtime/appendText" ||
    request.method === "thread/realtime/appendSpeech"
  )
    instanceCodexVoice(id, request.method, params, send, notify);
  else if (request.method === "account/read" && quotaFixture)
    send({ id, result: { account: { type: "chatgpt", email: "codex@example.test", planType: "plus" } } });
  else if (request.method === "config/read")
    send({
      id,
      result: {
        config: { model_provider: currentProvider, ...(ephemeralAuth && { cli_auth_credentials_store: "ephemeral" }) },
        origins: {},
        layers: null,
      },
    });
  else if (request.method === "configRequirements/read") send({ id, result: { requirements: null } });
  else if (request.method === "account/rateLimits/read") {
    const rateLimits = codexLimits(usagePercent);

    send({
      id,
      result: {
        rateLimits,
        rateLimitsByLimitId: quotaFixture
          ? {
              codex: {
                ...rateLimits,
                secondary: {
                  usedPercent: usagePercent,
                  windowDurationMins: 10080,
                  resetsAt: Math.floor(Date.now() / 1000) + 3600,
                },
              },
            }
          : null,
        ordinaryUsageAllowed: quotaFixture ? usagePercent < 100 : null,
        accountId: quotaFixture ? "fixture-workspace" : null,
        rateLimitResetCredits: null,
      },
    });
  } else if (request.method === "model/list") {
    const models =
      process.env["PROFILE_PROBE"] === "mention-catalog"
        ? [{ id: "fixture-model", displayName: "Fixture model", isDefault: true, supportedReasoningEfforts: [] }]
        : [];

    send({ id, result: { data: models, nextCursor: null } });
  } else if (["thread/start", "thread/resume", "thread/fork"].includes(request.method)) {
    const session = request.method === "thread/resume" ? params.threadId : crypto.randomUUID();
    const file = join(home, "sessions", `${session}.json`);

    if (request.method === "thread/start" && existsSync(join(home, "reject-new-session"))) {
      send({ id, error: { code: -32000, message: "Target account login expired" } });
      continue;
    }

    // A real rollout (sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl, e.g. an imported one) resumes too.
    const rollout = readdirSync(join(home, "sessions"), { recursive: true })
      .map(String)
      .find((p) => p.endsWith(`-${session}.jsonl`));

    // Codex's own answer for a session it can't find (a test drops this marker into the home to get it).
    if (request.method === "thread/resume" && existsSync(join(home, "no-rollout"))) {
      send({ id, error: { code: -32600, message: `no rollout found for thread id ${session}` } });
      continue;
    }

    if (request.method === "thread/resume" && !existsSync(file) && !rollout) {
      send({ id, error: { code: -32000, message: "Session missing from CODEX_HOME" } });
      continue;
    }

    if (request.method === "thread/resume" && rollout) {
      const meta = decodeJsonObject(JSON.parse(readFileSync(join(home, "sessions", rollout), "utf8").split("\n")[0]!));
      const saved = jsonObject(meta["payload"])?.["model_provider"];

      // Codex 0.166 validates the saved route before applying modelProvider, even on cold resume.
      if (saved !== currentProvider || existsSync(join(home, "refuse-import-resume"))) {
        send({
          id,
          error: {
            code: -32600,
            message: `This chat uses model provider "${saved}", which is no longer configured. Restore this provider's configuration to continue.`,
          },
        });
        continue;
      }
    }

    writeFileSync(file, "{}");
    providers.set(session, params.modelProvider);

    if (params.ephemeral) ephemeral.add(session);
    instructions.set(session, params.baseInstructions ?? "");

    if (params.config) botServers.set(session, codexBotConfig(params.config));

    const config = Schema.decodeUnknownSync(
      Schema.Struct({ mcp_servers: Schema.optionalKey(Schema.Record(Schema.String, HttpMcp)) }),
    )(params.config ?? {});

    const server = config.mcp_servers?.["canopy_connectors"];
    workspaces.set(session, { cwd: params.cwd, server });
    catalogs.set(session, await httpTools(server));
    recordProbe("codex", request.method, session, params.modelProvider);

    const type = Match.value(String(params.sandbox)).pipe(
      Match.when("workspace-write", () => "workspaceWrite"),
      Match.when("danger-full-access", () => "dangerFullAccess"),
      Match.orElse(() => "readOnly"),
    );

    send({
      id,
      result: {
        thread: { id: session, path: null, ephemeral: params.ephemeral },
        model: params.model,
        modelProvider: params.modelProvider,
        approvalPolicy: params.approvalPolicy,
        sandbox: {
          type,
          networkAccess: request.method === "thread/resume" && process.env["PROFILE_PROBE"] === "unexpected-network",
        },
      },
    });
  } else if (request.method === "skills/list" && process.env["PROFILE_PROBE"] === "mention-catalog") {
    const cwd = params.cwds[0];
    recordProbe("codex", "skills/list", cwd);

    if (existsSync(join(cwd, "fail-skills"))) {
      send({ id, error: { code: -32000, message: "Fixture could not list skills." } });
      continue;
    }

    const skill = { name: "fixture-skill", path: join(home, "skills", "fixture-skill", "SKILL.md"), enabled: true };
    send({
      id,
      result: { data: [{ cwd, skills: [{ ...skill, scope: "user", description: "Fixture skill" }], errors: [] }] },
    });
  } else if (request.method === "plugin/list" && process.env["PROFILE_PROBE"] === "mention-catalog") {
    recordProbe("codex", "plugin/list", params.cwds[0]);
    void releaseProbe("HOLD:mention-plugins").then(() => {
      const plugin = { name: "fixture-plugin", id: "fixture-plugin@market", installed: true, enabled: true };
      send({ id, result: { marketplaces: [{ name: "market", plugins: [plugin] }] } });
      recordProbe("codex", "plugin/list completed");
    });
  } else if (request.method === "mcpServerStatus/list") {
    const attachFailed =
      process.env["PROFILE_PROBE"] === "connector-failure" &&
      !existsSync(join(dirname(process.env["INSTANCE_TRACE"]!), "release-attach"));

    const names = catalogs.get(params.threadId) ?? [];

    // Omit only the fake connector's tools so the platform catalog stays intact.
    const attached = attachFailed
      ? names.filter((name) => !name.endsWith("__read_marker") && !name.endsWith("__write_marker"))
      : names;

    send({
      id,
      result: {
        data: [
          {
            name: "canopy_connectors",
            runtimeStatus: "connected",
            toolsError: null,
            tools: Object.fromEntries(attached.map((name) => [name, { name }])),
          },
        ],
        nextCursor: null,
      },
    });
  } else if (request.method === "turn/start") void turn(id, params);
  else if (request.method === "turn/interrupt") {
    recordProbe("codex", "turn/interrupt", params.threadId);
    interrupted.add(params.turnId);
    send({ id, result: {} });
    notify("turn/completed", {
      threadId: params.threadId,
      turn: { id: params.turnId, status: "interrupted", items: [], error: null },
    });
  } else if (request.method === "turn/steer") {
    recordProbe("codex", "turn/steer", params.threadId);

    if (process.env["PROFILE_PROBE"] === "provider-warnings")
      for (let attempt = 0; attempt < 3; attempt++)
        notify("error", {
          threadId: params.threadId,
          turnId: "",
          willRetry: false,
          error: decodeJsonObject(turnError),
        });
    recordInput(
      "codex",
      params.input.map((i: { type: string; text?: string; path?: string }) => ({
        type: i.type,
        text: i.text,
        image: i.path?.split("/").pop(),
      })),
    );
    const text = params.input.map((part: { text?: string }) => part.text ?? "").join("\n");
    send({ id, result: { turnId: params.expectedTurnId } });

    if (text.endsWith("FIXTURE_UNCONFIRMED_BOT_STEER")) continue;
    notify("item/completed", {
      threadId: params.threadId,
      turnId: params.expectedTurnId,
      item: {
        id: crypto.randomUUID(),
        type: "userMessage",
        content: [{ type: "text", text, text_elements: [] }],
        clientId: params.clientUserMessageId,
      },
    });
  } else send({ id, result: {} });
}
