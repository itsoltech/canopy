import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentToolResultSchema, type AgentToolCall, type AgentToolResult } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { BOT_READ_ATTACHMENT_TOOL, type JsonObject } from "@canopy/domain";
import { canonicalJson } from "../store/instance-config.ts";
import type { BotRuntimeOptions } from "./runtime.ts";
import type { BotsRuntime } from "./runtime.ts";
import { turnCatalog } from "./policy.ts";
import { runToolCall, WAITING } from "./turn-steps.ts";
import type { BotTurn } from "./types.ts";
import { botConfiguration } from "./store-views.ts";
import { slackDownloadAttachments } from "../connectors/slack-download-tool.ts";
import { failed } from "../connectors/calls.ts";
import { connectorResultFields } from "./mcp-result.ts";
import { classifyBotOperation } from "./operation-outcome.ts";
import { readBotAttachmentResult } from "./read-attachment.ts";

const decodeArgs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));
const isJson = Schema.is(Schema.Json);
const isPlatformError = Schema.is(Schema.Struct({ error: Schema.String }));

/** Uses the existing bot executors; MCP never bypasses approvals or the turn lease. */
export class HarnessTools {
  readonly #pending = new Map<string, { name: string; args: string; task: Promise<AgentToolResult> }>();
  constructor(
    readonly options: BotRuntimeOptions,
    readonly run: BotsRuntime["run"],
    readonly active: (id: string) => { turn: BotTurn; abort: AbortController } | undefined,
    readonly waiting: (turnId: string, waiting: boolean) => void,
    readonly stopping: () => boolean,
  ) {}
  handle(call: AgentToolCall, workerId: string): Promise<AgentToolResult> {
    if (call.cancelled)
      return this.run((s) => s.abandonHarnessCall(this.options.userId, workerId, call)).then(() =>
        create(AgentToolResultSchema, { callId: call.callId, isError: true, content: "This request expired." }),
      );
    const key = `${workerId}/${call.botId}/${call.turnId}/${call.callId}`;
    const pending = this.#pending.get(key);
    const args = decodeArgs(call.argumentsJson);

    if (!call.botId || call.threadId !== call.botId || Option.isNone(args))
      return Promise.resolve(
        create(AgentToolResultSchema, {
          callId: call.callId,
          isError: true,
          content: "Invalid bot tool request",
        }),
      );
    const normalized = canonicalJson(args.value);

    if (pending) {
      if (pending.name === call.toolName && pending.args === normalized) return pending.task;

      return Promise.resolve(
        create(AgentToolResultSchema, {
          callId: call.callId,
          isError: true,
          content: "The tool request changed while resuming",
        }),
      );
    }

    const task = this.#handle(call, workerId, args.value)
      .then((result) => {
        this.#checkRunning();

        return result;
      })
      .finally(() => this.#pending.delete(key));

    this.#pending.set(key, { name: call.toolName, args: normalized, task });

    return task;
  }
  #checkRunning(): void {
    // Shutdown releases the lease, not the user's approval. Leave the worker's call unanswered
    // so it resends the same id to the next gateway instead of recording an interruption.
    if (this.stopping()) throw new Error("Gateway stopping; resend the bot tool call after reconnect");
  }
  async #handle(call: AgentToolCall, workerId: string, args: JsonObject): Promise<AgentToolResult> {
    const expiresAt = call.expiresAt ? timestampDate(call.expiresAt) : undefined;

    const reply = (content: string, isError = false) =>
      create(AgentToolResultSchema, {
        callId: call.callId,
        content,
        resultJson: content,
        isError,
      });

    for (;;) {
      this.#checkRunning();

      if (expiresAt && Date.now() >= expiresAt.getTime()) {
        await this.run((s) => s.abandonHarnessCall(this.options.userId, workerId, call));

        return reply("This request expired.", true);
      }

      if (!(await this.run((s) => s.harnessAuthorized(this.options.userId, workerId, call.botId, call.turnId))))
        return reply("Bot turn unavailable", true);
      const active = this.active(call.turnId);

      // On gateway restart the expired lease is claimed before the re-sent call executes.
      if (!active) {
        await Bun.sleep(250);
        continue;
      }

      if (active.abort.signal.aborted) return reply("Bot turn interrupted", true);
      const turn = active.turn;

      if (turn.conversation_id && !(await this.run((s) => s.originEnabled(turn))))
        return reply("External conversation is unavailable", true);
      const config = botConfiguration(await this.run((s) => s.owned(this.options.userId, turn.bot_id)));

      if (turn.handoff_configuration) return reply("Tools are unavailable during handoff", true);

      try {
        const access = await this.run((s) => s.memoryAccess(this.options.userId, turn));
        const { tools } = await turnCatalog(this.options, config, turn, access);

        const result = await runToolCall(
          { options: this.options, run: this.run, keepLease: true, ...(expiresAt && { expiresAt }) },
          turn,
          active.abort,
          tools,
          {
            id: call.callId,
            name: call.toolName,
            arguments: args,
          },
        );

        if (result === WAITING) {
          this.waiting(turn.id, true);
          await Bun.sleep(250);
          continue;
        }

        this.waiting(turn.id, false);

        // The worker may have received a catalog without account IDs before the gateway upgraded.
        const tool = tools.find((entry) => entry.name === call.toolName);

        if (tool?.source === "platform" && tool.name === BOT_READ_ATTACHMENT_TOOL) {
          const file = readBotAttachmentResult(result);

          if (file) {
            const answer = reply(JSON.stringify({ attachment_id: file.attachmentId }));
            answer.attachments = [file];

            return answer;
          }
        }

        const isError =
          isPlatformError(result) || (!!tool && classifyBotOperation(tool, "completed", result) === "denied");

        // Direct automation screenshots use MCP image blocks too. Keep their bytes out of the text transcript.
        if (
          !tool ||
          (tool.source !== "mcp" && !["use_desktop", "use_browser", "use_device"].includes(tool.name)) ||
          !isJson(result)
        )
          return reply(JSON.stringify(result ?? null), isError);

        return create(AgentToolResultSchema, {
          callId: call.callId,
          ...connectorResultFields(result),
          isError: isError || failed(result),
          attachments: tool.source === "mcp" ? slackDownloadAttachments(result, tool.name) : [],
        });
      } catch {
        this.waiting(turn.id, false);

        return reply("Bot tool unavailable or interrupted", true);
      }
    }
  }
}
