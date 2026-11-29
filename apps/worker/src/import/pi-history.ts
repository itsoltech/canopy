import { ItemStatus, type ImportedTurn } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { isNumber, jsonObject, jsonString } from "../providers/json.ts";
import { withOutput } from "../providers/claude/content-mapping.ts";
import { MalformedSessionError } from "./claude-index.ts";
import type { PageResult } from "./claude-history.ts";
import { maskedRecord, type Masker } from "./masking.ts";
import { indexPi, piPrompt, piRecords, piText, type PiCli } from "./pi-tree.ts";
import type { SourceFile } from "./read.ts";
import { timeMs } from "./scan-types.ts";
import { draft, finish, setItem, turnBytes, type TurnDraft } from "./turns.ts";

const ITEM_STATUS = { interrupted: ItemStatus.INTERRUPTED, failed: ItemStatus.FAILED, completed: ItemStatus.COMPLETED };

interface PiPageInput {
  readonly agentCli: PiCli;
  readonly file: SourceFile;
  readonly end: number;
  readonly cursor: number;
  readonly threadId: string;
  readonly masker: Masker;
  readonly maxBytes: number;
  /** Worker-signed source key plus the snapshot's prefix digest. */
  readonly snapshotKey: string;
}

// One current import like the Claude reader. No transcript text is cached.
let cached: { key: string; index: ReturnType<typeof indexPi> } | undefined;

export function readPiPage(input: PiPageInput): PageResult {
  const { file, end, cursor, threadId, masker, maxBytes } = input;
  const key = JSON.stringify([input.snapshotKey, file.root, file.path, end, input.agentCli]);
  const index = cached?.key === key ? cached.index : indexPi(file, end, input.agentCli);
  cached = { key, index };
  const record = piRecords(file, end);
  const start = cursor === 0 ? 0 : index.positions.get(cursor);

  if (start === undefined) throw new MalformedSessionError("the import cursor is no longer on the active Pi branch");
  const turns: ImportedTurn[] = [];
  let turn: TurnDraft | undefined;
  let turnStart = index.read;
  let bytes = 0;
  let turnInputBytes = 0;

  const close = () => {
    if (!turn) return;
    const finished = finish(threadId, index.sessionId, turn, masker);
    turns.push(finished);
    bytes += turnBytes(finished);
    turn = undefined;
  };

  const skipped = cursor === 0 ? index.skipped : 0;

  for (let at = start; at < index.active.length; at++) {
    const node = index.active[at]!;

    if (node.prompt) {
      close();

      if (turns.length && bytes >= maxBytes)
        return { turns, next: node.offset, read: node.offset, done: false, skipped };
      turnInputBytes = 0;
    }

    turnInputBytes += node.end - node.offset;

    if (turnInputBytes > 32 * 1024 ** 2) throw new MalformedSessionError("a Pi turn exceeds the import size limit");

    const entry = maskedRecord(record(node), masker);

    if (!entry) continue;
    const kind = entry["type"];
    const message = kind === "message" ? jsonObject(entry["message"]) : undefined;
    const prompt = piPrompt(entry);
    const role = message?.["role"];
    const time = timeMs(entry["timestamp"]) ?? timeMs(message?.["timestamp"]);
    const id = jsonString(entry["id"]) || String(node.offset);

    if (!turn) {
      turn = draft(id, piText(prompt?.["content"]), time);
      turn.providerTurnRef = id;
      turn.status = prompt ? "interrupted" : "completed";
      turnStart = node.offset;
    }

    if (time !== undefined) turn.endedMs = time;

    if (role === "assistant" && message) applyAssistant(turn, message, id, time);
    else if (role === "toolResult" && message) applyToolResult(turn, message, time);
    else if (role === "bashExecution" && message) {
      const code = message["exitCode"];

      const content = {
        command: jsonString(message["command"]),
        output: jsonString(message["output"]),
        ...(isNumber(code) && Number.isInteger(code) && { exitCode: code }),
      };

      turn.status = message["cancelled"] ? "interrupted" : isNumber(code) && code !== 0 ? "failed" : "completed";
      setItem(turn, id, { case: "commandExecution", value: content }, ITEM_STATUS[turn.status], time);
    } else if (kind === "compaction" || kind === "branch_summary") {
      setItem(
        turn,
        id,
        { case: "contextCompaction", value: { summary: jsonString(entry["summary"]) } },
        ItemStatus.COMPLETED,
        time,
      );
    }
  }

  close();

  return { turns, next: turnStart, read: index.read, done: true, skipped };
}

function applyAssistant(turn: TurnDraft, message: JsonObject, id: string, at: number | undefined) {
  turn.model = jsonString(message["model"]) || turn.model;
  const reason = message["stopReason"];
  turn.status =
    reason === "error" ? "failed" : reason === "aborted" || reason === "toolUse" ? "interrupted" : "completed";
  turn.error = turn.status === "failed" ? jsonString(message["errorMessage"]) : "";
  const content = message["content"];

  if (!Array.isArray(content)) return;

  for (const [n, part] of content.entries()) {
    const block = jsonObject(part);
    const type = block?.["type"];

    if (type === "text") {
      setItem(
        turn,
        `${id}:${n}`,
        { case: "agentMessage", value: { text: jsonString(block?.["text"]) } },
        ItemStatus.COMPLETED,
        at,
      );
    } else if (type === "thinking") {
      const text = jsonString(block?.["thinking"]);

      if (text) setItem(turn, `${id}:${n}`, { case: "reasoning", value: { text } }, ItemStatus.COMPLETED, at);
    } else if (type === "toolCall") {
      const call = jsonString(block?.["id"]);

      if (!call) continue;
      const name = jsonString(block?.["name"]);
      const args = jsonObject(block?.["arguments"]) ?? {};

      const item =
        name === "bash"
          ? { case: "commandExecution" as const, value: { command: jsonString(args["command"]) } }
          : { case: "toolCall" as const, value: { name, inputJson: JSON.stringify(args) } };

      setItem(turn, call, item, ItemStatus.IN_PROGRESS, at);
    }
  }
}

function applyToolResult(turn: TurnDraft, message: JsonObject, at: number | undefined) {
  const call = jsonString(message["toolCallId"]);
  const tool = turn.items.get(call)?.item.content;

  if (!tool) return;
  const failed = message["isError"] === true;
  setItem(
    turn,
    call,
    withOutput(tool, piText(message["content"]), failed),
    failed ? ItemStatus.FAILED : ItemStatus.COMPLETED,
    at,
  );
}
