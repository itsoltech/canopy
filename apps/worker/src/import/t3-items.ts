import { ItemStatus } from "@canopy/contracts";
import {
  isJsonObject,
  isString,
  isNumber,
  listOf,
  objectOf,
  objectsOf,
  str,
  type JsonObject,
  type JsonValue,
} from "@canopy/domain/json";
import { timeMs } from "./scan-types.ts";
import type { setItem } from "./turns.ts";

type Content = Parameters<typeof setItem>[2];

export function t3Status(status: string | null, streaming?: JsonValue) {
  switch (status) {
    case "declined":
      return ItemStatus.DECLINED;
    case "failed":
    case "error":
      return ItemStatus.FAILED;
    case "running":
    case "queued":
    case "idle":
    case "pending":
    case "waiting":
    case "cancelled":
    case "interrupted":
    case "inProgress":
      return ItemStatus.INTERRUPTED;
    default:
      return streaming === true ? ItemStatus.INTERRUPTED : ItemStatus.COMPLETED;
  }
}

// Tool input/output may contain inline multimedia. Binary imports use the attachment importer and its byte budget.
function textData(value: JsonValue | undefined, depth = 0): JsonValue | undefined {
  if (depth > 64) return "[Nested data omitted on import]";

  if (Array.isArray(value)) return listOf(value).map((v) => textData(v, depth + 1) ?? null);

  if (isJsonObject(value)) {
    if (
      value["type"] === "image" ||
      value["type"] === "audio" ||
      value["type"] === "image_url" ||
      value["type"] === "input_image" ||
      value["type"] === "base64"
    )
      return "[Media omitted on import]";

    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, textData(v, depth + 1) ?? null]));
  }

  if (str(value).startsWith("data:") && /^data:[^,]{0,256};base64,/i.test(str(value)))
    return "[Media omitted on import]";

  return value;
}

export function asText(value: JsonValue | undefined) {
  const clean = textData(value);

  return isString(clean) ? clean : clean === undefined ? "" : JSON.stringify(clean);
}

export function asJson(value: JsonValue | undefined) {
  return value === undefined ? "" : JSON.stringify(textData(value));
}

function count(value: JsonValue | undefined) {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
}

export function planSteps(value: JsonValue | undefined) {
  return objectsOf(value).map((step) => ({
    text: str(step["text"]) || str(step["step"]),
    status: step["status"] === "running" ? "in_progress" : str(step["status"]),
  }));
}

const fileOperations = new Map([
  ["create", "add"],
  ["remove", "delete"],
  ["modify", "update"],
]);

export function fileChanges(body: JsonObject): Content {
  const hunks = objectsOf(body["changes"]);
  const old = str(body["oldStr"]);
  const next = str(body["newStr"]);

  const diff =
    str(body["diffStr"]) ||
    [old && "-" + old.replaceAll("\n", "\n-"), next && "+" + next.replaceAll("\n", "\n+")].filter(Boolean).join("\n");

  const file = str(body["fileName"]);

  const changes = (hunks.length ? hunks : [{ path: file }]).map((h, i) => {
    const path = str(h["path"]) || file;
    const operation = str(h["operation"]) || str(objectOf(h["kind"])["type"]) || str(h["kind"]);

    const kind = fileOperations.get(operation) ?? (operation || "update");
    const oldPath = str(h["oldPath"]);
    const movePath = oldPath ? path : str(objectOf(h["kind"])["move_path"]);

    return {
      path: oldPath || path,
      kind: movePath ? "move" : kind,
      diff: str(h["diff"]) || (i === 0 ? diff : ""),
      movePath,
    };
  });

  return { case: "fileChange", value: { changes } };
}

export function providerItem(type: string, fields: JsonObject): Content {
  return { case: "providerItem", value: { type: `t3.${type}`, json: asJson(fields) } };
}

// Interactive T3 cards become inert historical data. Keep prompts and outcomes; pairing, feedback traces
// and private-answer fields have no equivalent in an imported conversation.
const historicalFields = new Map(
  Object.entries({
    notification: ["summary", "detail", "outcome"],
    system_notice: ["message", "level"],
    error: ["failure", "retry"],
    run_interrupt_request: ["message"],
    run_interrupt_result: ["message"],
    user_input_request: ["questions", "responseMode"],
    approval_request: ["prompt", "reason", "requestKind", "options", "appName"],
    secret_request: ["label", "reason", "secretStatus"],
    link_request: ["label", "reason", "linkStatus"],
    feedback_request: ["feedbackStatus"],
    handoff_request: ["label", "continuationPrompt", "handoffStatus"],
    handoff: ["strategy", "summary", "toModel"],
    fork: ["source", "targetThreadId"],
    thread_created: ["targetThreadId", "targetModel"],
    checkpoint: ["checkpointId", "files", "filesTotal"],
    run_output: ["value"],
    provider_turn: ["model", "turnTokenUsage", "tokenUsage"],
  }),
);

export function historicItem(type: string, body: JsonObject): Content {
  const fields: Record<string, JsonValue> = {};
  const allowed = historicalFields.get(type);

  for (const key of ["title", "status", ...(allowed ?? [])]) {
    const value = body[key];

    if (value !== undefined) fields[key] = value;
  }

  return providerItem(type, fields);
}

export function t3Item(type: string, b: JsonObject, text: string, status: ItemStatus): Content {
  switch (type) {
    case "assistant_message":
      return { case: "agentMessage", value: { text, phase: str(b["phase"]) } };
    case "user_message":
      return { case: "userMessage", value: { text } };
    case "reasoning_message":
    case "reasoning":
      return { case: "reasoning", value: { text: text || str(b["text"]) } };
    case "system_message":
      return historicItem("system_notice", { message: text });
    case "proposed_plan":
      return { case: "plan", value: { text: text || str(b["markdown"]) } };
    case "todo_list":
      if (!str(b["explanation"])) return { case: "todoList", value: { items: planSteps(b["steps"]) } };

      return { case: "plan", value: { text: str(b["explanation"]), steps: planSteps(b["steps"]) } };
    case "file_change":
      return fileChanges(b);
    case "command_execution": {
      const start = timeMs(b["startedAt"]);
      const end = timeMs(b["completedAt"]);
      const durationMs = start !== undefined && end !== undefined ? BigInt(Math.max(0, end - start)) : undefined;
      const code = b["exitCode"];

      return {
        case: "commandExecution",
        value: {
          command: str(b["input"]),
          output:
            str(b["output"]) ||
            (b["outputOmitted"] === true ? "[Command output unavailable in the T3 projection]" : ""),
          ...(isNumber(code) &&
            Number.isInteger(code) &&
            code >= -2147483648 &&
            code <= 2147483647 && { exitCode: code }),
          ...(durationMs !== undefined && { durationMs }),
        },
      };
    }

    case "file_search":
      return {
        case: "toolCall",
        value: { name: "file_search", inputJson: asJson({ pattern: str(b["pattern"]) }), output: asJson(b["results"]) },
      };
    case "web_search":
      return {
        case: "webSearch",
        value: { query: listOf(b["patterns"]).map(str).join("\n"), resultsJson: asJson(b["results"]) },
      };
    case "dynamic_tool":
      return {
        case: "toolCall",
        value: {
          name: str(b["toolName"]) || str(b["title"]) || "tool",
          inputJson: asJson(b["input"]),
          output:
            asText(b["output"]) ||
            (b["outputOmitted"] === true ? "[Tool output unavailable in the T3 projection]" : ""),
          isError: status === ItemStatus.FAILED,
        },
      };
    case "compaction":
      return {
        case: "contextCompaction",
        value: {
          summary: str(b["summary"]),
          preTokens: count(b["beforeTokenCount"]),
          postTokens: count(b["afterTokenCount"]),
        },
      };
    case "subagent":
      return {
        case: "subagent",
        value: {
          agentType: str(b["driver"]),
          description: str(b["title"]),
          prompt: str(b["prompt"]),
          result: str(b["result"]),
          providerThreadId: str(b["childThreadId"]),
          taskId: str(b["subagentId"]),
          progress: { summary: str(b["progress"]) },
        },
      };
    default:
      return historicItem(type, b);
  }
}
