import { InteractionKind, ItemStatus, type Item } from "@canopy/contracts";
import { itemStatus } from "@canopy/domain";
import { cleanHistoryText, privateFile, publicToolText } from "./provider-history-redaction.ts";
import { taskListOf } from "@canopy/domain/task-list";
import type { TurnRow } from "./rows.ts";

export type HistoryText = {
  role: string;
  author?: string;
  kind: string;
  status: string;
  text: string;
};

type Input = TurnRow["input"];

export function historyInput(
  input: Input,
  role: string,
  kind: string,
  author?: string | null,
  paths?: ReadonlyMap<string, string>,
): HistoryText | undefined {
  // Shell input text may contain captured stdout as well as the command.
  if (privateFile.test(input.shellCommand ?? "")) return;
  const parts = [input.message ?? input.text ?? ""];

  if (input.message !== undefined) {
    for (const q of input.quotes ?? []) parts.push(`Quote: ${q.text}${q.comment ? "\n" + q.comment : ""}`);
  }

  for (const file of input.attachments ?? []) {
    const path = paths?.get(file.id);
    parts.push(`Attachment: ${file.name} (${file.mimeType}, ${file.id})${path ? " " + path : ""}`);
  }

  if (input.shellResult) parts.push(JSON.stringify(input.shellResult));
  const text = parts.filter(Boolean).join("\n");

  return text
    ? { role, ...(author && { author }), kind, status: "delivered", text: cleanHistoryText(text) }
    : undefined;
}

export function historyRole(trigger: string, sourceKind?: string | null, humanAnswer = false) {
  if (sourceKind === "answer") return humanAnswer ? "user" : "agent";

  if (["user", "import"].includes(trigger)) return "user";

  if (["agent_bus", "linked_agent", "bot"].includes(trigger)) return "agent";

  return "platform";
}

export function historyOutcome(status: string, reason: string) {
  return { role: "platform", kind: "turn", status, text: cleanHistoryText(reason || status) };
}

const privateTool =
  /(?:^|[./ _])(?:request_secret|list_project_secrets|agent_browser_fill_login|agent_browser_fill_one_time_code|read_provider_history|read_thread|get_thread|wait_threads)$/i;

// Conversation reads can quote another, subsequently hidden thread. Include only
// the agent's actions and receipts in portable history.
const portableBusActions = new Set([
  "start_thread",
  "spawn_thread",
  "send_message",
  "message_delegating_bot",
  "interrupt_thread",
  "close_thread",
  "switch_worktree",
  "schedule_wakeup",
  "schedule_recurring",
  "cancel_schedule",
  "stop_background_task",
  "link_pull_request",
  "watch_pr_checks",
  "cancel_pr_watch",
]);

function privateItem(c: Item["content"]) {
  if (c.case === "toolCall")
    return (
      privateTool.test(c.value.name) ||
      privateFile.test(c.value.inputJson) ||
      /\b(?:read_provider_history|request_secret|read_thread)\b/.test(c.value.inputJson)
    );

  return (c.case === "commandExecution" || c.case === "backgroundTask") && privateFile.test(c.value.command);
}

/** Only blobs actually read by the portable representation. Images and private calls never need hydration. */
export function historyBlobRefs(item: Item) {
  const c = item.content;

  if (privateItem(c)) return [];

  if (c.case === "fileChange")
    return c.value.changes.flatMap((f) =>
      f.diffBlob && !privateFile.test(f.path) && !privateFile.test(f.movePath) ? [f.diffBlob] : [],
    );

  if (c.case === "commandExecution" || c.case === "backgroundTask" || c.case === "toolCall")
    return c.value.outputBlob ? [c.value.outputBlob] : [];

  return [];
}

export function historyItem(item: Item, blobs: ReadonlyMap<string, string>): HistoryText | undefined {
  const c = item.content;
  const status = itemStatus(item);

  if (privateItem(c)) return;

  const make = (role: string, kind: string, text: string, state = status) =>
    text ? { role, kind, status: state, text: cleanHistoryText(text) } : undefined;

  const result = (kind: string, text: string) =>
    make(
      "tool",
      kind,
      text,
      [ItemStatus.IN_PROGRESS, ItemStatus.INTERRUPTED, ItemStatus.UNSPECIFIED].includes(item.status)
        ? "outcome unconfirmed"
        : status,
    );

  const output = (text: string, blob?: { sha256: string }) =>
    blob ? (blobs.get(blob.sha256) ?? (text || "[output unavailable]")) : text;

  const tasks = taskListOf(item);

  if (tasks)
    return make(
      "assistant",
      "plan",
      [tasks.note, ...tasks.steps.map((s) => `${s.status}: ${s.text}`)].filter(Boolean).join("\n"),
    );

  switch (c.case) {
    case "userMessage":
      return make(c.value.authorAgentId ? "agent" : "user", "message", c.value.text);
    case "agentMessage":
      return make(
        "assistant",
        c.value.phase || "message",
        [c.value.text, ...c.value.images.map((i) => `Image: ${i.name} (${i.mimeType}, ${i.attachmentId})`)]
          .filter(Boolean)
          .join("\n"),
      );
    case "plan":
      return make("assistant", "plan", c.value.text);
    case "contextCompaction":
      return make("assistant", "compaction", c.value.summary);
    case "commandExecution":
    case "backgroundTask": {
      const v = c.value;

      return result(
        c.case,
        [
          v.command,
          c.case === "commandExecution" ? c.value.cwd : c.value.description,
          v.exitCode !== undefined ? `Exit code: ${v.exitCode}` : "",
          output(v.output, v.outputBlob),
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }

    case "fileChange":
      return result(
        "fileChange",
        c.value.changes
          .filter((f) => !privateFile.test(f.path) && !privateFile.test(f.movePath))
          .map((f) => [f.kind, f.path, f.movePath, output(f.diff, f.diffBlob)].filter(Boolean).join(" "))
          .join("\n"),
      );
    case "toolCall":
      return result(
        c.value.name,
        [publicToolText(c.value.inputJson), publicToolText(output(c.value.output, c.value.outputBlob))]
          .filter(Boolean)
          .join("\n"),
      );
    case "agentBusCall": {
      const v = c.value;

      if (!portableBusActions.has(v.toolName)) return;

      return result(v.toolName, [v.argumentsJson, v.resultJson].filter(Boolean).join("\n"));
    }

    case "webSearch":
      return result("webSearch", [c.value.query, c.value.resultsJson].join("\n"));
    case "subagent":
      return make("agent", "subagent", [c.value.description, c.value.result].filter(Boolean).join("\n"));
    case "interactionPrompt": {
      const v = c.value;

      if (privateTool.test(v.toolName)) return;

      if (v.kind !== InteractionKind.QUESTION)
        return make("platform", "interaction", [v.toolName, v.outcome].filter(Boolean).join(" "));

      const answerer = v.answeredByBot
        ? "bot"
        : v.answeredByThreadId
          ? "agent"
          : v.answeredByUserId
            ? "user"
            : "platform";

      return make("platform", "question", `Question: ${v.requestJson}\n${answerer} answer: ${v.responseJson}`);
    }

    case "imageGallery":
      return make(
        "assistant",
        "images",
        [c.value.caption, ...c.value.images.map((i) => `${i.name} (${i.mimeType}, ${i.attachmentId}): ${i.alt}`)]
          .filter(Boolean)
          .join("\n"),
      );
    case "publishedVideo":
      return make(
        "assistant",
        "video",
        [c.value.caption, c.value.attachment?.name, c.value.attachment?.id].filter(Boolean).join("\n"),
      );
    case "visual":
      return make("assistant", "visual", [c.value.title, c.value.description, c.value.visualId].join("\n"));
    case "image":
      return make("tool", "image", [c.value.path, c.value.prompt, c.value.blob?.mimeType].filter(Boolean).join("\n"));
    default:
      return;
  }
}
