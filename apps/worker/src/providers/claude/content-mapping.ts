import type { ThreadEventInit } from "../../journal/index.ts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { ItemStatus, type ItemSchema } from "@canopy/contracts";
import { isAgentBusTool, isPlatformServer, VIEW_IMAGE_TOOL, type JsonValue } from "@canopy/domain";
import { commandStatus } from "@canopy/domain/items";
import { Match, Schema } from "effect";
import { isString, jsonObject, jsonString } from "../json.ts";
import { SSH_SHELL, sshShellLabel } from "../ssh-shell-tool.ts";
import { THREAD_SHELL } from "../thread-shell-tool.ts";

type Content = NonNullable<MessageInitShape<typeof ItemSchema>["content"]>;

/** `mcp__canopy__x` → `x`. */
function platformTool(name: string): string | undefined {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);

  return mcp && isPlatformServer(mcp[1]) ? mcp[2] : undefined;
}

export function emptyContent(kind: "text" | "thinking"): Content {
  return kind === "text" ? { case: "agentMessage", value: { text: "" } } : { case: "reasoning", value: { text: "" } };
}

/** `final_answer` marks text of a message that ended its turn (stop reason `end_turn`, no tool use). */
export function textContent(kind: "text" | "thinking", text: string, final = false, harnessError = false): Content {
  const phase = harnessError ? "harness_error" : final ? "final_answer" : "";

  return kind === "text"
    ? { case: "agentMessage", value: { text, ...(phase && { phase }) } }
    : { case: "reasoning", value: { text } };
}

/** Claude Code tools as platform items; anything unknown is a generic tool call. */
export function toolContent(name: string, input: JsonValue | undefined): Content {
  const args = jsonObject(input) ?? {};
  const str = (key: string) => jsonString(args[key]);
  // The platform's view_image: an image item; its preview comes from the tool result (images/previews.ts).
  const platform = platformTool(name);

  if (platform === VIEW_IMAGE_TOOL) return { case: "image", value: { path: str("path"), source: VIEW_IMAGE_TOOL } };

  if (platform === THREAD_SHELL) return { case: "commandExecution", value: { command: str("command") } };

  if (platform === SSH_SHELL) return { case: "commandExecution", value: { command: sshShellLabel(input) } };

  if (platform && isAgentBusTool(platform)) {
    return { case: "agentBusCall", value: { toolName: platform, argumentsJson: JSON.stringify(args) } };
  }

  switch (name) {
    case "Bash":
    case "PowerShell":
      return { case: "commandExecution", value: { command: str("command") } };
    case "Write":
      return {
        case: "fileChange",
        value: { changes: [{ path: str("file_path"), kind: "add", diff: prefixLines(str("content"), "+") }] },
      };
    case "Edit":
      return {
        case: "fileChange",
        value: {
          changes: [{ path: str("file_path"), kind: "update", diff: editDiff(str("old_string"), str("new_string")) }],
        },
      };
    case "MultiEdit": {
      const edits = Array.isArray(args["edits"])
        ? args["edits"].flatMap((value) => {
            const edit = jsonObject(value);

            return edit ? [edit] : [];
          })
        : [];

      const diff = edits.map((e) => editDiff(jsonString(e["old_string"]), jsonString(e["new_string"]))).join("\n");

      return { case: "fileChange", value: { changes: [{ path: str("file_path"), kind: "update", diff }] } };
    }

    case "NotebookEdit":
      return {
        case: "fileChange",
        value: { changes: [{ path: str("notebook_path"), kind: "update", diff: prefixLines(str("new_source"), "+") }] },
      };
    case "WebSearch":
      return { case: "webSearch", value: { query: str("query") } };
    case "ExitPlanMode":
      return { case: "plan", value: { text: str("plan") } };
    case "TodoWrite": {
      const todos = Array.isArray(args["todos"])
        ? args["todos"].flatMap((value) => {
            const todo = jsonObject(value);

            return todo ? [todo] : [];
          })
        : [];

      return {
        case: "todoList",
        value: { items: todos.map((t) => ({ text: jsonString(t["content"]), status: jsonString(t["status"]) })) },
      };
    }

    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name);

      return {
        case: "toolCall",
        value: { server: mcp?.[1] ?? "", name: mcp?.[2] ?? name, inputJson: JSON.stringify(args) },
      };
    }
  }
}

export function completeToolResult(
  content: Content,
  output: string,
  failed: boolean,
  { name = "", plan = "" }: { name?: string; plan?: string } = {},
) {
  const status = failed ? ItemStatus.FAILED : ItemStatus.COMPLETED;

  const completed = withOutput(content, output, failed, plan);

  const platform = platformTool(name);

  if (completed.case !== "commandExecution" || (!failed && platform !== THREAD_SHELL && platform !== SSH_SHELL))
    return { status, content: completed };

  // The SDK prefixes native failures with the exit code. Both Canopy shells also report successful exits.
  const exit = /^Exit code (-?\d+)(?:\r?\n|$)/.exec(output);
  const exitCode = exit ? Number(exit[1]) : undefined;

  const interrupted =
    failed && output.slice(exit ? exit[0].length : 0).startsWith("[Request interrupted by user for tool use]");

  const command: Content = {
    case: "commandExecution",
    value: { ...completed.value, ...(exitCode !== undefined && { exitCode }) },
  };

  return { status: interrupted ? ItemStatus.INTERRUPTED : commandStatus(status, exitCode), content: command };
}

export function withOutput(content: Content, output: string, failed: boolean, plan = ""): Content {
  switch (content.case) {
    case "plan":
      return plan ? { case: "plan", value: { ...content.value, text: plan } } : content;
    case "commandExecution":
      return { case: "commandExecution", value: { ...content.value, output } };
    case "toolCall":
      return { case: "toolCall", value: { ...content.value, output, isError: failed } };
    case "agentBusCall":
      return { case: "agentBusCall", value: { ...content.value, resultJson: output, isError: failed } };
    case "webSearch":
      return { case: "webSearch", value: { ...content.value, resultsJson: output } };
    case "image":
      return failed ? { case: "image", value: { ...content.value, detail: output } } : content;
    default:
      return content;
  }
}

export function resultText(content: JsonValue | undefined): string {
  if (isString(content)) return content;

  if (!Array.isArray(content)) return "";

  return content
    .map((value) => {
      const c = jsonObject(value);

      return Match.value(c?.["type"]).pipe(
        Match.when("text", () => jsonString(c?.["text"])),
        Match.when("tool_reference", () => `[${c?.["tool_name"]}]`),
        Match.orElse(() => `[${c?.["type"]}]`),
      );
    })
    .join("\n");
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function editDiff(before: string, after: string): string {
  return [prefixLines(before, "-"), prefixLines(after, "+")].filter(Boolean).join("\n");
}

export const StreamEvent = Schema.Struct({
  type: Schema.String,
  index: Schema.optionalKey(Schema.Number),
  message: Schema.optionalKey(Schema.Struct({ id: Schema.optionalKey(Schema.String) })),
  content_block: Schema.optionalKey(Schema.Struct({ type: Schema.optionalKey(Schema.String) })),
  delta: Schema.optionalKey(
    Schema.Struct({
      type: Schema.optionalKey(Schema.String),
      text: Schema.optionalKey(Schema.String),
      thinking: Schema.optionalKey(Schema.String),
      stop_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});

export type StreamEvent = typeof StreamEvent.Type;

/** Full messages are never dropped: without mapped content they are kept as raw_json only. */
export function atLeastOne(
  bodies: NonNullable<ThreadEventInit["body"]>[],
  event: (body: ThreadEventInit["body"] | undefined) => ThreadEventInit,
): ThreadEventInit[] {
  return bodies.length > 0 ? bodies.map((body) => event(body)) : [event(undefined)];
}
