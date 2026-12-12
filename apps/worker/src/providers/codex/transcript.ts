import { RolloutCompaction } from "./rollout-compaction.ts";
import { CodexConsumedUsage } from "./consumed-usage.ts";
import type { ConsumedUsage } from "../token-usage.ts";
import type { v2 } from "@canopy/codex-protocol";
import { ItemStatus, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import type { ThreadEventInit } from "../../journal/index.ts";
import type { HarnessRecord, TurnEnd } from "../harness-record.ts";
import { CodexEventMapper, codexErrorCode } from "./mapping.ts";
import { Schema } from "effect";
import { isPlatformServer, type JsonObject, type JsonValue } from "@canopy/domain";
import { isBoolean, isNumber, isString, jsonObject, jsonString } from "../json.ts";
import { decodeResponseItem } from "./rollout.ts";
import { readCodexRollout } from "./recovery-rollout.ts";

const TokenUsage = Schema.Struct({
  input_tokens: Schema.optionalKey(Schema.Number),
  cache_write_input_tokens: Schema.optionalKey(Schema.Number),
  total_tokens: Schema.optionalKey(Schema.Number),
  cached_input_tokens: Schema.optionalKey(Schema.Number),
  output_tokens: Schema.optionalKey(Schema.Number),
  reasoning_output_tokens: Schema.optionalKey(Schema.Number),
});

type TokenUsage = typeof TokenUsage.Type;

const isAsyncQuestions = Schema.is(
  Schema.Array(
    Schema.Struct({ title: Schema.String, options: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))) }),
  ),
);

/**
 * One turn as Codex recorded it in its rollout (docs/durability.md, "Rekoncyliacja z transkryptu harnessu").
 *
 * The rollout has, per turn: `task_started` / `turn_context` (the turn begins), `event_msg item_completed` with every
 * finished item under the same id app-server uses (user and agent messages, reasoning, commands, file changes, tool
 * calls), the model's `response_item`s (code-mode cells, shell calls without an item), `token_count`, and the end:
 * `task_complete` (with `error` when the turn failed, e.g. a 401 from the model provider) or `turn_aborted` (with
 * the reason, "interrupted" when the client asked). The items go through the same mapper as live notifications, so
 * they come out with the ids and shapes the live events had.
 */
export async function readCodexTurn(
  path: string,
  offset: number,
  codexTurnId: string,
  platformTurnId: string,
  sessionId = "",
): Promise<HarnessRecord | undefined> {
  const records = await readCodexRollout(path, offset, sessionId);
  let target = codexTurnId || undefined;
  let current: string | undefined;

  const mapper = new CodexEventMapper({
    startTurn: () => platformTurnId,
    turnId: (turn) => (turn === target ? platformTurnId : undefined),
    isCommandTurn: () => true,
  });

  const events: ThreadEventInit[] = [];
  let end: TurnEnd | undefined;
  const consumed = new CodexConsumedUsage();
  const compact = new RolloutCompaction();
  let usages: ConsumedUsage[] = [];
  let provenModel = "";
  let seen = false;

  for (const raw of records) {
    const record = jsonObject(raw);
    const payload = jsonObject(record?.["payload"]);

    if (!record || !payload) continue;
    const counts = compact.observe(record["type"], payload);
    const turnOf = isString(payload["turn_id"]) ? payload["turn_id"] : undefined;

    if (turnOf && turnOf === target) seen = true;

    if (record["type"] === "turn_context" || (record["type"] === "event_msg" && payload["type"] === "task_started")) {
      current = turnOf;
      // turn_context.model is requested configuration, not proof of the model that served a rerouted response.
      provenModel = "";
      // Without the Codex turn id, the first turn after the offset is this one (one turn at a time per thread).
      target ??= current;

      if (current === target) seen = true;
      continue;
    }

    if (record["type"] === "event_msg" && payload["type"] === "model_rerouted" && current === target)
      provenModel = jsonString(payload["to_model"]) ?? "";

    if (record["type"] === "event_msg" && payload["type"] === "token_count") {
      const info = jsonObject(payload["info"]);
      const total = info?.["total_token_usage"];
      const last = info?.["last_token_usage"];
      const model = jsonString(payload["model"]) || jsonString(info?.["model"]) || provenModel;

      if (model && current === target) consumed.setModel(model, current);

      if (total != null && last != null) {
        const snapshots = consumed.cumulative(
          current ?? "",
          {
            total: rolloutUsage(Schema.decodeUnknownSync(TokenUsage)(total)),
            last: rolloutUsage(Schema.decodeUnknownSync(TokenUsage)(last)),
            modelContextWindow: null,
          },
          current === target && !!model,
        );

        if (current === target && model) usages = snapshots;
      }
    }

    if (!target) continue;

    if (record["type"] === "event_msg" && payload["type"] === "item_completed" && turnOf === target) {
      const item = threadItem(payload["item"]);

      if (item)
        events.push(
          ...mapper.map(
            {
              method: "item/completed",
              params: { threadId: "", turnId: target, item, completedAtMs: 0 },
            },
            counts,
          ),
        );
    } else if (record["type"] === "response_item" && current === target) {
      events.push(
        ...mapper.map({
          method: "rawResponseItem/completed",
          params: { threadId: "", turnId: target, item: decodeResponseItem(payload) },
        }),
      );
    } else if (record["type"] === "event_msg" && payload["type"] === "task_complete" && turnOf === target) {
      end = completion(jsonObject(payload["error"]));
    } else if (record["type"] === "event_msg" && payload["type"] === "turn_aborted" && turnOf === target) {
      const reason = isString(payload["reason"]) ? payload["reason"] : "aborted";
      // "interrupted": the client (the platform, for its user) asked; anything else Codex decided itself.
      end = {
        outcome: TurnOutcome.INTERRUPTED,
        source: reason === "interrupted" ? TurnEndSource.USER : TurnEndSource.SYSTEM,
        reason,
      };
    }
  }

  if (!target || !seen) return undefined;

  // Shell calls Codex reported no item for come out at the turn's end, like live.
  const turn = {
    id: target,
    rootTurnId: null,
    items: [],
    itemsView: "full",
    status: "interrupted",
    error: null,
    startedAt: null,
    completedAt: null,
    durationMs: null,
  } satisfies v2.Turn;

  events.push(
    ...mapper
      .map({ method: "turn/completed", params: { threadId: "", turn } })
      .filter((e) => e.body?.case !== "turnFinished"),
  );

  return {
    items: itemsOf(events),
    consumedUsages: usages,
    ...(end && {
      end: {
        ...end,
        providerTurnRef: target,
      },
    }),
  };
}

function completion(error: JsonObject | undefined): TurnEnd {
  return error
    ? {
        outcome: TurnOutcome.FAILED,
        source: TurnEndSource.HARNESS,
        reason: isString(error["message"]) ? error["message"] : "the turn failed",
        errorCode: codexErrorCode(error["codex_error_info"]),
      }
    : { outcome: TurnOutcome.COMPLETED, source: TurnEndSource.UNSPECIFIED, reason: "" };
}

function rolloutUsage(usage: TokenUsage): v2.TokenUsageBreakdown {
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cachedInputTokens: usage.cached_input_tokens ?? 0,
    cacheWriteInputTokens: usage.cache_write_input_tokens ?? 0,
    reasoningOutputTokens: usage.reasoning_output_tokens ?? 0,
    totalTokens: usage.total_tokens ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
  };
}

/** Last state of every item the events touch, in first-seen order (deltas are not in the rollout). */
function itemsOf(events: ThreadEventInit[]): HarnessRecord["items"] {
  const items = new Map<string, HarnessRecord["items"][number]>();

  for (const event of events) {
    const body = event.body;

    if (body?.case !== "itemStarted" && body?.case !== "itemCompleted") continue;
    const item = body.value.item;

    if (!item?.itemId) continue;
    const known = items.get(item.itemId);

    // A start never replaces what finished.
    if (body.case === "itemStarted" && known && known.status !== ItemStatus.IN_PROGRESS) continue;
    items.set(item.itemId, item);
  }

  return [...items.values()];
}

/**
 * A rollout item (Codex's internal turn item: PascalCase type, snake_case fields) as the app-server item the mapper
 * reads. Unknown types are kept whole (provider_item).
 */
export function threadItem(raw: JsonValue | undefined): v2.ThreadItem | undefined {
  const item = jsonObject(raw);

  if (!item) return undefined;

  if (!isString(item["type"]) || !isString(item["id"])) return undefined;
  const id = item["id"];
  const status = camelStatus(item["status"]);

  const as = (value: JsonObject) => {
    // SAFETY: This rollout adapter normalizes every field read by mapItem below. Other generated
    // app-server metadata is absent from rollouts and is never read by the mapper. Unknown types
    // only use the checked id/type and their original JSON in its providerItem fallback.
    return { id, ...value } as v2.ThreadItem;
  };

  switch (item["type"]) {
    case "UserMessage":
      return as({
        type: "userMessage",
        content: Array.isArray(item["content"]) ? item["content"] : [],
        clientId: str(item["client_id"]) || null,
      });
    case "AgentMessage":
      return as({
        type: "agentMessage",
        text: texts(item["content"]),
        phase: str(item["phase"]) || null,
        questions: isAsyncQuestions(item["questions"]) ? item["questions"] : null,
      });
    case "Reasoning":
      return as({ type: "reasoning", summary: strings(item["summary_text"]), content: strings(item["raw_content"]) });
    case "CommandExecution": {
      const duration = Schema.decodeUnknownSync(
        Schema.NullishOr(
          Schema.Struct({ secs: Schema.optionalKey(Schema.Number), nanos: Schema.optionalKey(Schema.Number) }),
        ),
      )(item["duration"]);

      return as({
        type: "commandExecution",
        command: commandText(item["command"]),
        cwd: fileUri(str(item["cwd"])),
        processId: str(item["process_id"]) || null,
        status,
        aggregatedOutput: isString(item["aggregated_output"]) ? item["aggregated_output"] : null,
        exitCode: isNumber(item["exit_code"]) ? item["exit_code"] : null,
        durationMs: duration ? Math.round((duration.secs ?? 0) * 1000 + (duration.nanos ?? 0) / 1e6) : null,
      });
    }

    case "FileChange": {
      const changes = jsonObject(item["changes"]) ? Object.entries(jsonObject(item["changes"]) ?? {}) : [];

      return as({
        type: "fileChange",
        status,
        changes: changes.map(([path, value]) => {
          const change = jsonObject(value) ?? {};

          return {
            path,
            kind: { type: str(change["type"]) || "update", move_path: str(change["move_path"]) || null },
            diff: str(change["unified_diff"]) || str(change["content"]),
          };
        }),
      });
    }

    case "McpToolCall": {
      const error = item["error"];
      const server = str(item["server"]);
      const result = item["result"] ?? null;
      const decoded = jsonObject(result);

      return as({
        type: "mcpToolCall",
        server,
        tool: str(item["tool"]),
        arguments: item["arguments"] ?? null,
        status,
        // Bot MCP media blocks are for the model. Recovery needs only the text and references.
        result:
          isPlatformServer(server) && Array.isArray(decoded?.["content"])
            ? {
                ...decoded,
                content: decoded["content"].filter((block) => {
                  const kind = jsonObject(block)?.["type"];

                  return kind !== "image" && kind !== "audio";
                }),
              }
            : result,
        error: error
          ? {
              message: isString(error) ? error : str(jsonObject(error)?.["message"]) || JSON.stringify(error),
            }
          : null,
      });
    }

    case "DynamicToolCall":
      return as({
        type: "dynamicToolCall",
        tool: str(item["tool"]),
        namespace: str(item["namespace"]) || null,
        arguments: item["arguments"] ?? null,
        status,
        contentItems: Array.isArray(item["content_items"]) ? item["content_items"] : null,
        success: isBoolean(item["success"]) ? item["success"] : null,
      });
    case "ImageView":
      return as({ type: "imageView", path: fileUri(str(item["path"])) });
    case "Plan":
      return as({ type: "plan", text: str(item["text"]) });
    case "ContextCompaction":
      return as({ type: "contextCompaction" });
    case "Extension":
      if (item["kind"] === "web.search") return as({ type: "webSearch", query: str(item["query"]) });

      return as({ ...item, type: "extension" });
    default:
      return as({ ...item, type: item["type"].charAt(0).toLowerCase() + item["type"].slice(1) });
  }
}

function camelStatus(value: JsonValue | undefined): string {
  switch (value) {
    case "in_progress":
    case "inProgress":
      return "inProgress";
    case "failed":
    case "declined":
    case "completed":
      return value;
    default:
      return "completed";
  }
}

function str(value: JsonValue | undefined): string {
  return jsonString(value);
}

function strings(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.map((v) => (isString(v) ? v : str(jsonObject(v)?.["text"]))) : [];
}

function texts(content: JsonValue | undefined): string {
  return Array.isArray(content) ? content.map((c) => jsonString(jsonObject(c)?.["text"])).join("") : "";
}

/** argv as app-server shows it: shell-quoted words joined by spaces. */
function commandText(command: JsonValue | undefined): string {
  if (isString(command)) return command;

  if (!Array.isArray(command)) return "";

  return command
    .map((word) =>
      isString(word) && /^[\w@%+=:,./-]+$/.test(word) ? word : `'${String(word).replaceAll("'", `'\\''`)}'`,
    )
    .join(" ");
}

function fileUri(path: string): string {
  return path.startsWith("file://") ? decodeURIComponent(path.slice("file://".length)) : path;
}
