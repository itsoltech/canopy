import { AcpError } from "./event-stream.ts";
import type {
  PermissionRequest,
  ReceivedContent,
  SessionUpdate,
  ToolCall,
  ToolCallContent,
  WireObject,
  WireValue,
} from "./types.ts";
import { isCount, isText, isWireObject, list, object, string } from "./wire.ts";

function content(value: WireValue | undefined): ReceivedContent {
  const row = object(value, "content");
  const type = string(row["type"], "content.type");

  switch (type) {
    case "text":
      return { ...row, type, text: string(row["text"], "text") };
    case "audio":
    case "image":
      return { ...row, type, data: string(row["data"], "data"), mimeType: string(row["mimeType"], "mimeType") };
    case "resource_link":
      return { ...row, type, name: string(row["name"], "name"), uri: string(row["uri"], "uri") };
    case "resource": {
      const resource = object(row["resource"], "resource");

      if (isText(resource["text"]))
        return { ...row, type, resource: { ...resource, uri: string(resource["uri"], "uri"), text: resource["text"] } };
      break;
    }
  }

  return { type: "unrecognized", raw: row };
}

function toolContent(value: WireValue | undefined): ToolCallContent {
  const row = object(value, "tool call content");

  switch (row["type"]) {
    case "content":
      return { ...row, type: "content", content: content(row["content"]) };
    case "terminal":
      return { ...row, type: "terminal", terminalId: string(row["terminalId"], "terminalId") };
    case "diff": {
      const patch = row["patch"];

      const changes = list(row["changes"], "diff.changes").flatMap((item) => {
        const change = object(item, "diff change");

        // A future operation can identify its files differently.
        if (!isText(change["path"])) return [];

        return [
          {
            ...change,
            operation: string(change["operation"], "diff.operation"),
            path: change["path"],
            ...(isText(change["oldPath"]) && { oldPath: change["oldPath"] }),
          },
        ];
      });

      return {
        ...row,
        type: "diff",
        changes,
        ...(isWireObject(patch) && {
          patch: {
            ...patch,
            format: string(patch["format"], "diff format"),
            text: string(patch["text"], "patch text"),
          },
        }),
      };
    }

    default:
      return { type: "unrecognized", raw: row };
  }
}

const kinds = new Set<string>([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
]);

const statuses = new Set<string>(["pending", "in_progress", "paused", "completed", "failed", "cancelled"]);

function isKind(value: WireValue | undefined): value is NonNullable<ToolCall["kind"]> {
  return isText(value) && kinds.has(value);
}

function isStatus(value: WireValue | undefined): value is NonNullable<ToolCall["status"]> {
  return isText(value) && statuses.has(value);
}

function toolCall(row: WireObject): ToolCall {
  const locations = row["locations"];
  const items = row["content"];
  const kind = row["kind"];
  const status = row["status"];
  const title = row["title"];

  return {
    ...row,
    toolCallId: string(row["toolCallId"], "toolCallId"),
    ...(title !== undefined && { title: isText(title) ? title : "" }),
    ...(kind !== undefined && { kind: isKind(kind) ? kind : "other" }),
    ...(status !== undefined && { status: isStatus(status) ? status : "pending" }),
    ...(items !== undefined && { content: list(items ?? [], "tool call content").map(toolContent) }),
    ...(locations !== undefined && {
      locations: list(locations ?? [], "tool call locations").map((entry) => {
        const location = object(entry, "location");

        return {
          ...location,
          path: string(location["path"], "location.path"),
          ...(isCount(location["line"]) && { line: location["line"] }),
        };
      }),
    }),
  };
}

export function permissionRequest(
  id: string | number,
  params: WireObject,
  tools: ReadonlyMap<string, ToolCall>,
): PermissionRequest {
  const sessionId = string(params["sessionId"], "sessionId");
  const title = string(params["title"], "permission title");
  const subject = params["subject"] == null ? undefined : object(params["subject"], "permission subject");
  let tool: ToolCall = { toolCallId: `permission:${id}`, title, kind: "other" };

  if (subject?.["type"] === "tool_call") {
    const patch = toolCall(object(subject["toolCall"], "permission tool call"));
    tool = { title, ...tools.get(patch.toolCallId), ...patch };
  } else if (subject?.["type"] === "command") {
    tool = {
      toolCallId: isText(subject["toolCallId"]) ? subject["toolCallId"] : tool.toolCallId,
      title,
      kind: "execute",
      rawInput: { command: string(subject["command"], "command"), cwd: string(subject["cwd"], "command cwd") },
    };
  }

  const ids = new Set<string>();

  const options = list(params["options"], "permission options").flatMap((choice): PermissionRequest["options"] => {
    const row = object(choice, "permission option");
    const optionId = string(row["optionId"], "optionId");

    if (ids.has(optionId)) throw new AcpError("Duplicate ACP permission option ID", -32602);
    ids.add(optionId);
    const kind = row["kind"];

    if (kind !== "allow_once" && kind !== "reject_once" && kind !== "allow_always" && kind !== "reject_always")
      return [];

    return [{ optionId, name: string(row["name"], "option name"), kind }];
  });

  return {
    sessionId,
    title,
    toolCall: tool,
    options,
    ...(isText(params["description"]) && { description: params["description"] }),
    ...(subject && { subject }),
  };
}

export function normalizeUpdate(row: WireObject, tools: Map<string, ToolCall>): SessionUpdate {
  const sessionUpdate = string(row["sessionUpdate"], "sessionUpdate");
  const messageId = row["messageId"];

  switch (sessionUpdate) {
    case "agent_message":
    case "agent_thought":
    case "user_message": {
      const blocks = row["content"];

      return {
        ...row,
        sessionUpdate,
        messageId: string(messageId, "messageId"),
        ...(blocks !== undefined && { content: blocks === null ? null : list(blocks, "message content").map(content) }),
      };
    }

    case "agent_message_chunk":
    case "agent_thought_chunk":
    case "user_message_chunk":
      return { ...row, sessionUpdate, messageId: string(messageId, "messageId"), content: content(row["content"]) };
    case "tool_call_update": {
      const tool = toolCall(row);
      const previous = tools.get(tool.toolCallId);
      tools.set(tool.toolCallId, { ...previous, ...tool });

      return { ...tool, sessionUpdate: previous ? "tool_call_update" : "tool_call" };
    }

    case "tool_call_content_chunk":
      return {
        ...row,
        sessionUpdate,
        toolCallId: string(row["toolCallId"], "toolCallId"),
        content: toolContent(row["content"]),
      };
    case "plan_update": {
      const plan = object(row["plan"], "plan");

      if (plan["type"] !== "items") return { sessionUpdate: "unrecognized", raw: row };
      const planId = string(plan["planId"], "planId");

      const entries = list(plan["entries"], "plan entries").map((value) => {
        const entry = object(value, "plan entry");

        return {
          ...entry,
          content: string(entry["content"], "plan entry content"),
          status: string(entry["status"], "plan entry status"),
        };
      });

      return { ...row, sessionUpdate: "plan", planId, entries };
    }

    case "usage_update": {
      const used = row["used"];
      const size = row["size"];
      const cost = row["cost"];

      if (!isCount(used) || !isCount(size)) throw new AcpError("Invalid ACP usage update");

      return {
        ...row,
        sessionUpdate,
        used,
        size,
        ...(isWireObject(cost) &&
          isCount(cost["amount"]) &&
          isText(cost["currency"]) && { cost: { amount: cost["amount"], currency: cost["currency"] } }),
      };
    }

    case "available_commands_update":
      return {
        ...row,
        sessionUpdate,
        availableCommands: Array.from(list(row["availableCommands"], "availableCommands")),
      };
    default:
      return { sessionUpdate: "unrecognized", raw: row };
  }
}
