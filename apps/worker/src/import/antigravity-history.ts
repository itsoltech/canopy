import { ItemStatus, type ImportedTurn } from "@canopy/contracts";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { isJsonObject, isNumber, jsonString } from "../providers/json.ts";
import { MalformedSessionError } from "./claude-index.ts";
import { PagePosition, type PageResult } from "./claude-history.ts";
import { maskedRecord, type Masker } from "./masking.ts";
import { lines, parseLine, type SourceFile } from "./read.ts";
import { antigravityPrompt, antigravitySessionId } from "./scan-antigravity.ts";
import { timeMs } from "./scan-types.ts";
import { draft, finish, setItem, turnBytes, type TurnDraft } from "./turns.ts";

interface PageInput {
  readonly file: SourceFile;
  readonly end: number;
  readonly cursor: number;
  readonly threadId: string;
  readonly masker: Masker;
  readonly maxBytes: number;
}

interface PendingTool {
  readonly id: string;
  readonly name: string;
  readonly inputJson: string;
}

interface ConversationTurn {
  readonly turn: TurnDraft;
  tools: PendingTool[];
}

function stepStatus(entry: JsonObject): ItemStatus {
  if (entry["status"] === "DONE") return ItemStatus.COMPLETED;

  if (entry["status"] === "ERROR" || entry["status"] === "INVALID") return ItemStatus.FAILED;

  return ItemStatus.INTERRUPTED;
}

/** PLANNER_RESPONSE declares the calls in order. Subsequent model steps carry their results. */
function planner(state: ConversationTurn, entry: JsonObject, step: number, at: number | undefined) {
  const { turn } = state;
  const status = stepStatus(entry);
  const text = jsonString(entry["content"]);
  const thinking = jsonString(entry["thinking"]);
  const model = jsonString(entry["model"]);

  if (model) turn.model = model;

  if (thinking) setItem(turn, `thinking-${step}`, { case: "reasoning", value: { text: thinking } }, status, at);

  if (text) setItem(turn, `message-${step}`, { case: "agentMessage", value: { text } }, status, at);
  const calls = entry["tool_calls"];
  state.tools = Array.isArray(calls) ? calls.flatMap((call, index) => tool(call, step, index)) : [];

  for (const call of state.tools)
    setItem(
      turn,
      call.id,
      { case: "toolCall", value: { name: call.name, inputJson: call.inputJson } },
      ItemStatus.IN_PROGRESS,
      at,
    );

  turn.error = jsonString(entry["error"]);
  turn.status = status === ItemStatus.FAILED ? "failed" : "interrupted";

  if (status === ItemStatus.COMPLETED && text && state.tools.length === 0) turn.status = "completed";
}

function tool(value: JsonValue, step: number, index: number): PendingTool[] {
  if (!isJsonObject(value)) return [];
  const name = jsonString(value["name"]);

  return name ? [{ id: `tool-${step}-${index}`, name, inputJson: JSON.stringify(value["args"] ?? {}) }] : [];
}

function applyStep(state: ConversationTurn, entry: JsonObject, step: number, at: number | undefined) {
  const { turn } = state;

  if (entry["type"] === "ERROR_MESSAGE") {
    turn.status = "failed";
    turn.error = jsonString(entry["error"]) || jsonString(entry["content"]);
  } else if (entry["source"] === "MODEL") {
    if (entry["type"] === "PLANNER_RESPONSE") planner(state, entry, step, at);
    else {
      const call = state.tools.shift();

      if (!call) return;
      const status = stepStatus(entry);

      setItem(
        turn,
        call.id,
        {
          case: "toolCall",
          value: {
            name: call.name,
            inputJson: call.inputJson,
            output: jsonString(entry["content"]) || jsonString(entry["error"]),
            isError: status === ItemStatus.FAILED,
          },
        },
        status,
        at,
      );
    }
  } else return;

  if (at !== undefined) turn.endedMs = at;
}

export function readAntigravityPage(input: PageInput): PageResult {
  const sessionId = antigravitySessionId(input.file);
  const turns: ImportedTurn[] = [];
  const position = new PagePosition(input.cursor);
  let state: ConversationTurn | undefined;
  let skipped = 0;
  let sourceBytes = 0;
  let bytes = 0;

  const close = () => {
    if (!state) return;
    const turn = finish(input.threadId, sessionId, state.turn, input.masker);
    turns.push(turn);
    bytes += turnBytes(turn);
  };

  const maxStep = 16 * 1024 ** 2;

  for (const line of lines(input.file, input.cursor, input.end, maxStep)) {
    const size = line.end - line.offset;

    if (size - 1 > maxStep) throw new MalformedSessionError("an Antigravity step exceeds the import size limit");
    position.line(line.end);
    const entry = maskedRecord(parseLine(line.text), input.masker);
    const step = entry?.["step_index"];

    if (!entry || !isNumber(step) || !Number.isSafeInteger(step) || step < 0) {
      skipped += 1;
      continue;
    }

    const at = timeMs(entry["created_at"]);
    const prompt = antigravityPrompt(entry);

    if (prompt !== undefined) {
      close();

      if (turns.length > 0 && bytes >= input.maxBytes)
        return { turns, next: line.offset, read: line.offset, done: false, skipped };

      sourceBytes = 0;
      state = { turn: draft(String(step), prompt, at), tools: [] };
      state.turn.status = "interrupted";
      position.turn(line.offset);
    }

    if (!state) continue;
    sourceBytes += size;

    if (sourceBytes > 32 * 1024 ** 2)
      throw new MalformedSessionError("an Antigravity turn exceeds the import size limit");

    if (prompt === undefined) applyStep(state, entry, step, at);
  }

  close();

  return { turns, ...position.end(), done: true, skipped };
}
