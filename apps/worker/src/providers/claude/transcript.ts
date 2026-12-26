import { claudeCompactionItem } from "./compaction.ts";
import { ClaudeTranscriptUsage } from "./transcript-usage.ts";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ItemStatus, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import { readJsonl, type HarnessRecord, type TurnEnd } from "../harness-record.ts";
import { completeToolResult, resultText, toolContent } from "./content-mapping.ts";
import { Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import { isString, jsonObject } from "../json.ts";

const TranscriptEntry = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  uuid: Schema.optionalKey(Schema.String),
  isSidechain: Schema.optionalKey(Schema.Boolean),
  isApiErrorMessage: Schema.optionalKey(Schema.Boolean),
  error: Schema.optionalKey(Schema.String),
  apiError: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.optionalKey(
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      stop_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
      content: Schema.optionalKey(Schema.Json),
    }),
  ),
});

const decodeBlocks = Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject));

/**
 * One turn as Claude Code recorded it in the session transcript (docs/durability.md, "Rekoncyliacja z transkryptu
 * harnessu"): `<config dir>/projects/<project dir>/<session id>.jsonl`, everything after the offset the turn started
 * at (one turn at a time per session).
 *
 * - Assistant entries carry one content block each; blocks of one API message share `message.id`, so a block's index
 *   in its message is its position among them. Text and thinking get the live id `<message id>:<index>`, tool calls
 *   their tool_use id; a tool call finishes with the tool_result in a later user entry.
 * - The end: an assistant entry with `isApiErrorMessage` failed in the harness (`apiError`/`error` is the code, its
 *   text the message, e.g. a usage limit or a 401); a user entry "[Request interrupted by user…]" was interrupted on
 *   request; a last assistant entry that stopped (end_turn, stop_sequence, max_tokens, refusal) with no tool call
 *   waiting completed the turn. Anything else: the process stopped mid-turn (no end).
 * - Subagent entries (isSidechain) belong to their tool call, not to the turn's own items.
 */
export async function readClaudeTurn(
  home: string,
  sessionId: string,
  offset: number,
): Promise<HarnessRecord | undefined> {
  const path = transcriptPath(home, sessionId);

  if (!path) return undefined;
  const entries = await readJsonl(path, offset);
  const consumed = new ClaudeTranscriptUsage();
  const items = new Map<string, HarnessRecord["items"][number]>();
  const tools = new Map<string, { name: string; content: ReturnType<typeof toolContent> }>();
  const blocks = new Map<string, number>();
  let last: { stopReason: string | null; uuid: string; apiError?: { code: string; text: string } } | undefined;
  let interrupted = false;
  let seen = false;

  for (const raw of entries) {
    const record = jsonObject(raw);

    if (record) consumed.observe(record);

    if (!record || record["isSidechain"]) continue;

    if (record["type"] === "system" && record["subtype"] === "compact_boundary" && isString(record["uuid"])) {
      const metadata = jsonObject(record["compactMetadata"]);
      const item = claudeCompactionItem(record["uuid"], metadata?.["preTokens"], metadata?.["postTokens"]);
      items.set(item.itemId, item);
      seen = true;
      continue;
    }

    if (record["type"] !== "assistant" && record["type"] !== "user") continue;
    const entry = Schema.decodeUnknownSync(TranscriptEntry)(record);

    if (!entry.message) continue;
    seen = true;
    const content = entry.message.content;

    if (entry.type === "assistant") {
      interrupted = false;
      const messageId = entry.message.id ?? entry.uuid ?? "";
      const list = Array.isArray(content) ? decodeBlocks(content) : [];

      if (entry.isApiErrorMessage) {
        const text = list.map((b) => (b["type"] === "text" ? String(b["text"] ?? "") : "")).join("");
        last = {
          stopReason: entry.message.stop_reason ?? null,
          uuid: entry.uuid ?? "",
          apiError: { code: entry.apiError || entry.error || "api_error", text },
        };
        continue;
      }

      for (const block of list) {
        const index = blocks.get(messageId) ?? 0;
        blocks.set(messageId, index + 1);

        if (block["type"] === "text" || block["type"] === "thinking") {
          const text = String(block["type"] === "text" ? block["text"] : block["thinking"]);

          if (!text) continue;
          const itemId = `${messageId}:${index}`;
          items.set(itemId, {
            itemId,
            status: ItemStatus.COMPLETED,
            content:
              block["type"] === "text"
                ? { case: "agentMessage", value: { text } }
                : { case: "reasoning", value: { text } },
          });
        } else if (block["type"] === "tool_use") {
          const id = String(block["id"]);
          const name = String(block["name"]);
          const started = toolContent(name, block["input"]);
          tools.set(id, { name, content: started });
          items.set(id, { itemId: id, status: ItemStatus.IN_PROGRESS, content: started });
        }
      }

      last = { stopReason: entry.message.stop_reason ?? null, uuid: entry.uuid ?? "" };
      continue;
    }

    // user: tool results, an interruption, or a prompt (the worker journals prompts itself).
    const list: readonly JsonObject[] = isString(content)
      ? [{ type: "text", text: content }]
      : Array.isArray(content)
        ? decodeBlocks(content)
        : [];

    for (const block of list) {
      if (block["type"] === "text" && String(block["text"] ?? "").startsWith("[Request interrupted by user"))
        interrupted = true;

      if (block["type"] !== "tool_result") continue;
      const id = String(block["tool_use_id"]);
      const started = tools.get(id);

      if (!started) continue;
      items.set(id, {
        itemId: id,
        ...completeToolResult(started.content, resultText(block["content"]), block["is_error"] === true, {
          name: started.name,
        }),
      });

      // The model has not answered the result yet.
      if (last) last = { ...last, stopReason: null };
    }
  }

  if (!seen && consumed.snapshots().length === 0) return undefined;
  const waiting = [...items.values()].some((i) => i.status === ItemStatus.IN_PROGRESS);
  let end: TurnEnd | undefined;

  if (interrupted) end = { outcome: TurnOutcome.INTERRUPTED, source: TurnEndSource.USER, reason: "interrupted" };
  else if (last?.apiError)
    end = {
      outcome: TurnOutcome.FAILED,
      source: TurnEndSource.HARNESS,
      reason: last.apiError.text || last.apiError.code,
      errorCode: last.apiError.code,
    };
  else if (last && !waiting && last.stopReason && STOPPED.has(last.stopReason))
    end = { outcome: TurnOutcome.COMPLETED, source: TurnEndSource.UNSPECIFIED, reason: "" };

  return {
    items: [...items.values()],
    consumedUsages: consumed.snapshots(),
    ...(end && { end: { ...end, ...(last?.uuid && { providerTurnRef: last.uuid }) } }),
  };
}

const STOPPED: ReadonlySet<string> = new Set(["end_turn", "stop_sequence", "max_tokens", "refusal"]);

/** Session transcript of Claude Code: <config dir>/projects/<project dir>/<session id>.jsonl. */
export function transcriptPath(home: string, sessionId: string, singleFile = false): string | undefined {
  const projects = join(home, "projects");

  if (!existsSync(projects)) return undefined;

  let found: string | undefined;

  for (const dir of readdirSync(projects)) {
    const path = join(projects, dir, `${sessionId}.jsonl`);

    if (singleFile && existsSync(join(projects, dir, sessionId))) return undefined;

    if (!existsSync(path)) continue;

    if (!singleFile) return path;

    if (found) return undefined;
    found = path;
  }

  return found;
}
