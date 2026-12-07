import type { ConsumedUsage } from "../token-usage.ts";
import { create } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus, type Item } from "@canopy/contracts";
import type { PromptEvent, SessionUpdate, ToolCall, ToolCallContent } from "@canopy/acp";
import type { ThreadEventInit } from "../../journal/index.ts";
import { Match, Option, Schema } from "effect";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { commandStatus } from "@canopy/domain/items";
import { decodeJson, isString, isNumber } from "../json.ts";
import { inlineImages } from "../../images/previews.ts";
import { AcpMessages } from "./messages.ts";

const text = (value: JsonValue | undefined): string =>
  isString(value) ? value : value == null ? "" : JSON.stringify(value);

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** ACP tool updates are patches, not replacement items. Preserve inputs, diffs and output across updates. */
export class AcpEventMapper {
  readonly #items = new Map<string, Item>();
  readonly #tools = new Map<string, ToolCall>();
  readonly #messages: AcpMessages;
  usage: ConsumedUsage[] = [];

  constructor(
    readonly turnId: string,
    readonly cwd: string,
    readonly provider: string,
  ) {
    this.#messages = new AcpMessages(turnId, provider);
  }

  get lastAgentMessage() {
    return this.#messages.lastAgentMessage;
  }

  async handoff(event: Extract<PromptEvent, { type: "handoff" }>): Promise<ThreadEventInit[]> {
    return [{ turnId: this.turnId, rawJson: JSON.stringify(event) }];
  }

  async complete(event: Extract<PromptEvent, { type: "complete" }>): Promise<ThreadEventInit[]> {
    return [{ turnId: this.turnId, rawJson: JSON.stringify(event) }];
  }

  flush(status = ItemStatus.COMPLETED): ThreadEventInit[] {
    return this.#messages.flush(status);
  }

  protected platformTool(_tool: ToolCall): boolean {
    return false;
  }

  protected command(tool: ToolCall): boolean {
    return tool.kind === "execute";
  }

  update(update: SessionUpdate): ThreadEventInit[] {
    const messages = this.#messages.update(update);

    if (messages) return messages;
    const out: ThreadEventInit[] = [];
    const rawJson = JSON.stringify(update);

    const event = (body: NonNullable<ThreadEventInit["body"]>): ThreadEventInit => ({
      turnId: this.turnId,
      rawJson,
      body,
    });

    if (
      update.sessionUpdate === "tool_call" ||
      update.sessionUpdate === "tool_call_update" ||
      update.sessionUpdate === "tool_call_content_chunk"
    ) {
      out.push(...this.#messages.flush());
      const previous = this.#tools.get(update.toolCallId);

      const tool =
        update.sessionUpdate === "tool_call_content_chunk"
          ? { ...previous, toolCallId: update.toolCallId, content: [...(previous?.content ?? []), update.content] }
          : { ...previous, ...update };

      this.#tools.set(tool.toolCallId, tool);

      if (this.platformTool(tool)) return [...out, { turnId: this.turnId, rawJson }];
      const itemId = `${this.turnId}:${tool.toolCallId}`;
      const item = toolItem(itemId, tool, this.cwd, this.command(tool));
      this.#items.set(itemId, item);

      const mapped = event({
        case: item.status === ItemStatus.IN_PROGRESS ? "itemStarted" : "itemCompleted",
        value: { item },
      });

      if (item.status !== ItemStatus.IN_PROGRESS && item.content.case === "toolCall") {
        const mergedRaw = JSON.stringify(tool);

        if (mergedRaw !== rawJson && inlineImages(mergedRaw, itemId).length > inlineImages(rawJson, itemId).length) {
          // Retain the exact provider patch before the synthetic completion that carries inherited previews.
          out.push({ turnId: this.turnId, rawJson });
          mapped.rawJson = mergedRaw;
        }
      }

      out.push(mapped);
    } else if (update.sessionUpdate === "usage_update") {
      out.push(
        event({
          case: "usageUpdated",
          value: {
            contextUsage: {
              ...(Number.isSafeInteger(update.used) && update.used >= 0 && { usedTokens: BigInt(update.used) }),
              ...(Number.isSafeInteger(update.size) && update.size > 0 && { limitTokens: BigInt(update.size) }),
            },
            usage: {
              contextWindowTokens: Number.isSafeInteger(update.size) && update.size > 0 ? BigInt(update.size) : 0n,
            },
          },
        }),
      );
    } else if (update.sessionUpdate === "plan") {
      const item = create(ItemSchema, {
        itemId: `${this.turnId}:plan`,
        status: ItemStatus.COMPLETED,
        content: { case: "plan", value: { steps: update.entries.map((e) => ({ text: e.content, status: e.status })) } },
      });

      out.push(event({ case: "itemCompleted", value: { item } }));
    }

    // All known and unknown updates remain available in the durable raw transcript.
    if (out.length === 0) out.push({ turnId: this.turnId, rawJson });

    return out;
  }
  finish(status = ItemStatus.COMPLETED, markReply = false): ThreadEventInit[] {
    const result = this.#messages.finish(status, markReply);

    for (const item of this.#items.values())
      if (item.status === ItemStatus.IN_PROGRESS) {
        item.status = status;
        result.push({ turnId: this.turnId, body: { case: "itemCompleted", value: { item } } });
      }

    return result;
  }
}

function changes(diff: Extract<ToolCallContent, { type: "diff" }>) {
  if ("changes" in diff) {
    return diff.changes.map(({ operation, path, oldPath }) => ({
      path: operation === "move" && oldPath ? oldPath : path,
      kind: Match.value(operation).pipe(
        Match.when("modify", () => "update"),
        Match.when("copy", () => "add"),
        Match.orElse((kind) => kind),
      ),
      ...(operation === "move" && oldPath && { movePath: path }),
      // A single patch may cover several files. The raw update preserves the aggregate patch.
      diff: diff.changes.length === 1 ? (diff.patch?.text ?? "") : "",
    }));
  }

  return [
    {
      path: diff.path,
      kind: diff.oldText == null ? "add" : "update",
      diff: `--- ${diff.path}\n+++ ${diff.path}\n${(diff.oldText ?? "")
        .split("\n")
        .map((l) => `-${l}`)
        .join("\n")}\n${diff.newText
        .split("\n")
        .map((l) => `+${l}`)
        .join("\n")}`,
    },
  ];
}

function toolItem(itemId: string, tool: ToolCall, cwd: string, command: boolean): Item {
  const input: JsonObject = Option.getOrElse(decodeObject(tool.rawInput), () => ({}));
  const name = tool.title ?? "tool";

  const output =
    tool.content
      ?.flatMap((c) => (c.type === "content" && c.content.type === "text" ? [c.content.text] : []))
      .join("\n") || text(decodeJson(tool.rawOutput ?? null));

  const status = Match.value(tool.status).pipe(
    Match.when("completed", () => ItemStatus.COMPLETED),
    Match.when("failed", () => ItemStatus.FAILED),
    Match.when("cancelled", () => ItemStatus.INTERRUPTED),
    Match.orElse(() => ItemStatus.IN_PROGRESS),
  );

  const base = { itemId, status };

  if (command) {
    const raw: JsonObject = Option.getOrElse(decodeObject(tool.rawOutput), () => ({}));
    const exitCode = isNumber(raw["exit_code"]) ? raw["exit_code"] : undefined;

    return create(ItemSchema, {
      ...base,
      status: commandStatus(status, exitCode),
      content: {
        case: "commandExecution",
        value: {
          command: text(input["command"] ?? input["cmd"] ?? input["CommandLine"] ?? name),
          cwd: text(input["cwd"]) || cwd,
          output,
          ...(exitCode !== undefined && { exitCode }),
        },
      },
    });
  }

  const diffs = tool.content?.filter((c) => c.type === "diff") ?? [];

  if (diffs.length)
    return create(ItemSchema, {
      ...base,
      content: {
        case: "fileChange",
        value: {
          changes: diffs.flatMap(changes),
        },
      },
    });

  return create(ItemSchema, {
    ...base,
    content: {
      case: "toolCall",
      value: { name, inputJson: JSON.stringify(tool.rawInput ?? {}), output, isError: status === ItemStatus.FAILED },
    },
  });
}
