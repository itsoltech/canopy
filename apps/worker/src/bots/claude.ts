import { roomQuestionTimeout } from "./room-session.ts";
import { missingVaultSession, recordBotSession } from "./session-notice.ts";
import { query, type SpawnOptions, type SDKMessage, type Query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeEventMapper } from "../providers/claude/mapping.ts";
import { claudeProfileOptions } from "../providers/claude/profile.ts";
import { claudeExecutable } from "../providers/claude/executable.ts";
import { transcriptPath } from "../providers/claude/transcript.ts";
import { isClaudeEffort } from "../providers/models.ts";
import { statSync } from "node:fs";
import type { BotHarnessContext } from "./types.ts";
import { BotHarnessFailure } from "./types.ts";
import { rejectBotToolApproval } from "./failures.ts";
import { spawnClaude } from "../providers/claude/spawn.ts";
import { ClaudeUsage } from "../providers/claude/usage.ts";
import { NoticeLevel } from "@canopy/contracts";
import { claudeLimitError } from "../providers/usage-limits.ts";
import { claudeFastMode } from "../providers/claude/service-tier.ts";
import { admitClaudeBotInput, botClaudePrompts, consumedBotInput, nextBotMessage } from "./claude-input.ts";
import { ClaudeBotReply } from "./claude-reply.ts";
import { claudeBotTools } from "./claude-tool-results.ts";
import { claudeConnectorLoading } from "../providers/claude/connector-loading.ts";

async function observeUsage(ctx: BotHarnessContext, usage: ClaudeUsage, message: SDKMessage) {
  if (usage.observe(message))
    await ctx.record({
      body: {
        case: "notice",
        value: { code: "extra_usage", level: NoticeLevel.WARNING, message: "This turn uses extra usage credits." },
      },
    });
}

async function openClaudeSession(ctx: BotHarnessContext) {
  const { session } = ctx;
  const path = session.id && transcriptPath(session.home, session.id);
  const offset = path ? (statSync(path, { throwIfNoEntry: false })?.size ?? 0) : 0;
  const resumed = offset > 0;

  if (missingVaultSession(ctx, resumed ? session.id : undefined)) throw new BotHarnessFailure("vault_session_missing");
  const id = resumed ? session.id : crypto.randomUUID();
  session.save(id, resumed);

  const note = (sessionId: string) =>
    ctx.noteHarness({ harness: "claude", transcript: session.home, sessionId, offset, providerTurn: "" });

  await note(id);
  let reported = false;

  return {
    id,
    resumed,
    async observe(message: SDKMessage) {
      if (reported || message.type !== "system" || message.subtype !== "init") return;

      if (message.session_id !== id) {
        if (resumed) throw new BotHarnessFailure("session_mismatch");
        session.save(message.session_id, false);
        await note(message.session_id);
      }

      await recordBotSession(ctx, "claude", resumed);
      reported = true;
    },
  };
}

function botClaudeProfile(ctx: BotHarnessContext, deferLargeConnectors: boolean) {
  const profile = claudeProfileOptions(ctx.profile, process.env);
  const questionWait = roomQuestionTimeout(ctx.input);

  return {
    ...profile,
    env: {
      ...profile.env,
      CLAUDE_CONFIG_DIR: ctx.session.home,
      CLAUDE_SECURESTORAGE_CONFIG_DIR: ctx.session.secureStorageDir,
      ...(!deferLargeConnectors && { ENABLE_TOOL_SEARCH: "false" }),
      ...(questionWait && { MCP_TOOL_TIMEOUT: String(questionWait) }),
    },
  };
}

function botClaudeProcess() {
  let done = Promise.resolve();

  return {
    spawn: (options: SpawnOptions) => {
      const child = spawnClaude(options);
      done = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.once("error", () => resolve());
      });

      return child;
    },
    closed: () => done,
  };
}

/** Official Claude SDK: optional web tools and Canopy MCP, without local tools. */
export async function runClaudeBot(ctx: BotHarnessContext): Promise<void> {
  const { input, session, signal } = ctx;
  signal.throwIfAborted();
  const requestedServiceTier = input.serviceTier || "default";
  const fast = claudeFastMode(requestedServiceTier);
  const native = await openClaudeSession(ctx);
  const { resumed, id } = native;
  const webTools = input.webAccess ? ["WebSearch", "WebFetch"] : [];
  const deferLargeConnectors = claudeConnectorLoading(input.tools).hasDeferred;
  const builtInTools = deferLargeConnectors ? [...webTools, "ToolSearch"] : webTools;
  ctx.media?.configure(["text", "image"]);
  const tools = [...claudeBotTools(input.tools), ...(ctx.media?.tools() ?? [])];
  const allowedTools = [...builtInTools, ...tools.map((t) => `mcp__canopy__${t.name}`)];
  const content = await ctx.content(resumed);
  signal.throwIfAborted();
  const harness = botClaudeProcess();
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });

  const admitted = Promise.withResolvers<boolean>();
  const prompts = botClaudePrompts(ctx, id, content, fast ? admitted.promise : undefined);
  let q: Query | undefined;

  try {
    q = query({
      prompt: prompts,
      options: {
        ...botClaudeProfile(ctx, deferLargeConnectors),
        pathToClaudeCodeExecutable: claudeExecutable(ctx.executable),
        cwd: session.cwd,
        model: input.model,
        ...(isClaudeEffort(input.effort) && { effort: input.effort }),
        ...(resumed ? { resume: id } : { sessionId: id }),
        persistSession: true,
        settingSources: [],
        tools: builtInTools,
        allowedTools,
        strictMcpConfig: true,
        mcpServers: input.tools.length
          ? { canopy: { type: "http", ...ctx.mcp, ...(!deferLargeConnectors && { alwaysLoad: true }) } }
          : {},
        plugins: [],
        settings: { ...ctx.profile.runtime.claudeSettings, disableAllHooks: true, fastMode: fast },
        systemPrompt: input.instructions,
        maxTurns: 32,
        includePartialMessages: true,
        extraArgs: { "replay-user-messages": null },
        abortController: abort,
        spawnClaudeCodeProcess: harness.spawn,
      },
    });

    const mapper = new ClaudeEventMapper(input.turnId, resumed, requestedServiceTier);
    const reply = new ClaudeBotReply(ctx);

    admitted.resolve(await admitClaudeBotInput(q, fast, input.model, signal));

    const usage = new ClaudeUsage(ctx.onUsage, ctx.usageSnapshot);

    const messages = q[Symbol.asyncIterator]();
    let nextMessage = messages.next();
    let deferred = false;

    for (;;) {
      const next = deferred ? await nextBotMessage(nextMessage, signal) : await nextMessage;

      if (!next || next.done) {
        if (deferred) return;
        break;
      }

      const message = next.value;
      nextMessage = messages.next();
      void nextMessage.catch(() => {});
      await native.observe(message);
      const events = mapper.map(message);

      for (const event of events) if (event.body?.case === "usageUpdated") await ctx.record(event);

      signal.throwIfAborted();

      await observeUsage(ctx, usage, message);
      const started = await consumedBotInput(ctx, message);

      if (started || message.type === "assistant" || message.type === "stream_event") deferred = false;

      if (message.type === "assistant" && message.error)
        throw new BotHarnessFailure(
          message.error,
          message.message.content.map((block) => (block.type === "text" ? block.text : "")).join(""),
        );

      await reply.project(events);

      if (message.type === "result") {
        if (message.permission_denials?.some((denial) => allowedTools.includes(denial.tool_name)))
          await rejectBotToolApproval(ctx);

        if (message.subtype !== "success" || message.is_error)
          throw new BotHarnessFailure(
            claudeLimitError(message.subtype === "success" ? message.result : message.errors.join("; "))
              ? "usage_limit"
              : message.subtype === "success"
                ? "error_result"
                : message.subtype,
            message.subtype === "success" ? message.result : message.errors.join("; "),
          );

        await reply.finish(message.result);

        if (ctx.steering?.pending) {
          mapper.continueTurn(input.turnId);
          deferred = true;
          continue;
        }

        return;
      }
    }

    throw new BotHarnessFailure("process_exit");
  } finally {
    admitted.resolve(false);
    signal.removeEventListener("abort", cancel);
    prompts.close();
    abort.abort();
    q?.close();
    await harness.closed();
  }
}
