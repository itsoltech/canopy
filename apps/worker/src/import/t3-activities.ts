import { ItemStatus } from "@canopy/contracts";
import { isJsonObject, listOf, objectOf, objectsOf, str, type JsonObject } from "@canopy/domain/json";
import { asJson, asText, fileChanges, planSteps, providerItem, t3Item, t3Status } from "./t3-items.ts";
import { setItem, type TurnDraft } from "./turns.ts";

type Content = Parameters<typeof setItem>[2];

function toolContent(b: JsonObject, title: string, status: ItemStatus, previous?: Content): Content {
  const data = objectOf(b["data"]);
  const item = objectOf(data["item"]);
  const state = objectOf(data["state"]);
  const input = item["arguments"] ?? data["input"] ?? state["input"];

  const output =
    item["result"] ??
    item["aggregatedOutput"] ??
    data["result"] ??
    data["rawOutput"] ??
    state["output"] ??
    data["content"] ??
    data["output"] ??
    item["error"];

  const name =
    str(item["tool"]) ||
    str(data["toolName"]) ||
    str(data["tool"]) ||
    str(b["title"]) ||
    (previous?.case === "toolCall" ? previous.value?.name : "") ||
    title;

  switch (b["itemType"]) {
    case "command_execution": {
      const command = item["command"] ?? data["command"] ?? objectOf(input)["command"];
      const raw = objectOf(output);
      const logs = [str(raw["stdout"]), str(raw["stderr"])].filter(Boolean).join("\n");
      const content = raw["content"];
      const blocks = listOf(content).flatMap((v) => (isJsonObject(v) && v["type"] === "text" ? [str(v["text"])] : []));

      const body = {
        input: asText(command) || (previous?.case === "commandExecution" ? previous.value?.command : "") || name,
        output:
          logs ||
          str(content) ||
          blocks.join("\n") ||
          asText(output) ||
          (previous?.case === "commandExecution" ? previous.value?.output : "") ||
          "",
        exitCode: item["exitCode"] ?? data["exitCode"] ?? raw["exitCode"] ?? null,
      };

      return t3Item("command_execution", body, "", status);
    }

    case "file_change": {
      const changes = item["changes"] ?? data["changes"] ?? data["files"];

      if (objectsOf(changes).length) return fileChanges({ changes: changes ?? [], diffStr: str(data["diffStr"]) });

      if (str(data["fileName"]) || str(objectOf(input)["file_path"]))
        return fileChanges({
          fileName: str(data["fileName"]) || str(objectOf(input)["file_path"]),
          diffStr: str(data["diffStr"]),
          oldStr: str(objectOf(input)["old_string"]),
          newStr: str(objectOf(input)["new_string"]),
        });
      break;
    }
  }

  return {
    case: "toolCall",
    value: {
      name,
      server:
        str(item["server"]) ||
        str(data["server"]) ||
        (previous?.case === "toolCall" ? previous.value?.server : "") ||
        "",
      inputJson: asJson(input) || (previous?.case === "toolCall" ? previous.value?.inputJson : "") || "",
      output: asText(output) || (previous?.case === "toolCall" ? previous.value?.output : "") || str(b["detail"]),
      isError: status === ItemStatus.FAILED || status === ItemStatus.DECLINED,
    },
  };
}

export function addLegacyActivity(
  turn: TurnDraft,
  kind: string,
  b: JsonObject,
  title: string,
  tone: string | null,
  id: string,
  at: number | undefined,
) {
  const data = objectOf(b["data"]);
  const item = objectOf(data["item"]);

  const status = t3Status(
    str(item["status"]) ||
      str(b["status"]) ||
      (tone === "error" ? "failed" : kind === "tool.started" || kind === "tool.updated" ? "running" : "completed"),
  );

  let content: Content;
  let ref = "";

  if (["tool.started", "tool.updated", "tool.completed"].includes(kind)) {
    ref = str(b["toolCallId"]);
    content = toolContent(
      b,
      title,
      status,
      ref ? turn.items.get(JSON.stringify(["tool", turn.ref, ref]))?.item.content : undefined,
    );
  } else if (kind === "turn.plan.updated") {
    content = { case: "plan", value: { text: str(b["explanation"]), steps: planSteps(b["plan"]) } };
  } else if (kind === "context-compaction") {
    content = t3Item(
      "compaction",
      {
        summary: str(b["detail"]) || title,
        beforeTokenCount: b["beforeTokens"] ?? null,
        afterTokenCount: b["afterTokens"] ?? null,
      },
      "",
      status,
    );
  } else {
    const fields: Record<string, JsonObject[string]> = {};
    fields["summary"] = title;

    for (const key of [
      "title",
      "message",
      "detail",
      "description",
      "status",
      "decision",
      "reason",
      "requestKind",
      "questions",
      "taskId",
      "taskType",
      "usage",
      "usedTokens",
      "totalProcessedTokens",
      "maxTokens",
      "inputTokens",
      "cachedInputTokens",
      "outputTokens",
      "reasoningOutputTokens",
      "lastUsedTokens",
      "lastInputTokens",
      "lastCachedInputTokens",
      "lastOutputTokens",
      "lastReasoningOutputTokens",
      "cost",
      "toolUses",
      "durationMs",
      "summary",
    ]) {
      const v = b[key];

      if (v !== undefined && v !== null) fields[key] = v;
    }

    content = providerItem(kind, fields);
  }

  const toolId = (value: string) => JSON.stringify(["tool", turn.ref, value]);
  const key = ref ? toolId(ref) : id;
  const parent = str(b["parentToolUseId"]);
  setItem(turn, key, content, status, at, parent ? toolId(parent) : turn.items.get(key)?.item.parentItemId);
}
