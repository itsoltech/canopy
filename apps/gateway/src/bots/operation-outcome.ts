import { subscriptionEditTools } from "../messengers/provider.ts";
import { desktopError } from "@canopy/domain/remote-desktop-errors";
import { remoteDesktopNames } from "@canopy/domain/remote-desktop-tools";
import { Predicate, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { mcpResultTooLarge } from "./mcp-result.ts";
import { isSqlite, jsonObjectFunction } from "./storage.ts";
import { SLACK_POST_ACTION, SLACK_EDIT_ACTION } from "../connectors/slack-post-action.ts";
import type { ToolResult, ToolSpec } from "./types.ts";

type OperationTool = Pick<ToolSpec, "name" | "source" | "readOnly" | "remoteName">;

export type BotOperationOutcome = "performed" | "accepted" | "parked" | "denied" | "failed" | "unknown" | "read";

type ResultObject = { readonly [key: string]: ToolResult };

const isResultObject = (value: ToolResult): value is ResultObject => Predicate.isObject(value);

const slackConfirmation =
  /^(?:Posted in Slack as Canopy\. https:\/\/app\.slack\.com\/archives\/[CGD][A-Z0-9]{1,79}\/p\d{2,32}|Shared [1-9]\d* files? in Slack as Canopy\.)$/;

function receipt(names: readonly string[], outcome: BotOperationOutcome, fields: Schema.Struct.Fields) {
  return { names, outcome, fields: Object.keys(fields), matches: Schema.is(Schema.Struct(fields)) };
}

const id = Schema.NonEmptyString;
const yes = Schema.Literal(true);
const desktopMcp = { desktop: yes, operation: Schema.Literal("mcp") };

const desktopReads = new Set([
  "desktop_list_apps",
  "desktop_list_windows",
  "desktop_list_displays",
  "desktop_list_surfaces",
  "desktop_snapshot",
  "desktop_screenshot",
  "desktop_find",
  "desktop_get",
  "desktop_is",
  "desktop_list_notifications",
  "desktop_clipboard_get",
  "desktop_wait",
  "desktop_permissions",
  "desktop_status",
  "desktop_version",
  "desktop_session_state",
]);

const platformReceipts = [
  ...["browser", "device"].flatMap((kind) => [
    receipt(["use_" + kind], "read", {
      automation: Schema.Literal(kind),
      operation: Schema.Literals(["snapshot", "screenshot"]),
    }),
    receipt(["use_" + kind], "performed", {
      automation: Schema.Literal(kind),
      operation: Schema.Literals(["open", "close", "press", "click", "type", "fill"]),
    }),
  ]),
  receipt(["use_desktop"], "read", { desktop: yes, operation: Schema.Literals(["snapshot", "screenshot", "catalog"]) }),
  receipt(["use_desktop"], "read", { ...desktopMcp, name: Schema.Literals([...desktopReads]) }),
  receipt(["use_desktop"], "performed", {
    ...desktopMcp,
    name: Schema.Literals(
      [...remoteDesktopNames].filter((name) => name !== "desktop_background" && !desktopReads.has(name)),
    ),
  }),
  receipt(["use_desktop"], "read", {
    ...desktopMcp,
    name: Schema.Literal("desktop_background"),
    action: Schema.Literals(["windows", "snapshot"]),
  }),
  receipt(["use_desktop"], "performed", {
    ...desktopMcp,
    name: Schema.Literal("desktop_background"),
    action: Schema.Literals(["click", "set_value"]),
  }),
  receipt(["use_desktop"], "performed", {
    desktop: yes,
    operation: Schema.Literals(["open", "close", "press", "click", "type", "fill"]),
  }),
  receipt(["schedule_wakeup"], "performed", { schedule_id: id }),
  receipt(["send_message", "start_thread", "fork_thread"], "accepted", { thread_id: id, turn_id: id }),
  receipt(["send_bot_message"], "accepted", { status: Schema.Literal("queued"), bot_id: id, exchange_id: id }),
  receipt(["regenerate_title"], "accepted", { requested: yes }),
  receipt(["cancel_delegation"], "accepted", { status: Schema.Literal("interrupt_requested") }),
  receipt(["cancel_delegation"], "performed", { status: Schema.Literal("cancelled") }),
  receipt(["stop_background_task"], "accepted", { stopping: yes }),
  receipt(["message_user"], "performed", { delivered: yes }),
  receipt(["send_attachment"], "performed", { attachment_id: id, delivered: yes }),
  receipt(["send_attachment"], "accepted", {
    attachment_id: id,
    delivered: Schema.Literal(false),
    queued_for_reply: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  receipt(["post_slack_message"], "performed", {
    confirmation: Schema.String.check(Schema.isPattern(slackConfirmation)),
  }),
  receipt(subscriptionEditTools, "performed", { channel_id: id, message_id: id, version: Schema.Int }),
  receipt(["post_telegram_message", "post_discord_message"], "performed", { channel_id: id, message_id: id }),
  receipt(
    ["add_connector", "request_connector_sign_in", "create_bot", "create_project", "rename_project"],
    "performed",
    {
      id,
      name: Schema.NonEmptyString,
    },
  ),
  receipt(["create_bot_group"], "performed", { group_id: id, name: Schema.NonEmptyString }),
  receipt(["create_routine", "update_routine"], "performed", { id, cron: Schema.NonEmptyString }),
  receipt(["rename_thread"], "performed", { thread_id: id, title: Schema.NonEmptyString }),
  receipt(["set_thread_model"], "performed", { thread_id: id, model: Schema.NonEmptyString }),
  receipt(["cancel_schedule"], "performed", { cancelled: yes }),
  receipt(["cancel_schedule"], "performed", { id, status: Schema.Literal("cancelled") }),
  receipt(["delete_file", "delete_routine"], "performed", { deleted: yes }),
  receipt(["write_file", "download_file"], "performed", {
    name: Schema.NonEmptyString,
    size_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  receipt(["memory_save"], "performed", { note_id: id, revision: Schema.Int }),
  receipt(["ask_user"], "read", { answer: Schema.String }),
  receipt(["set_canopy_preference"], "performed", {
    id,
    status: Schema.Literal("saved"),
    version: Schema.NonEmptyString,
  }),
];

const projectedFields = new Set(platformReceipts.flatMap((rule) => rule.fields));

projectedFields.delete("status");

/** Compact projection for a bot_tool_calls row aliased as c. Keep files, MCP images and read payloads in storage. */
export function botOperationResultSql(sql: SqlClient.SqlClient) {
  const jsonObject = jsonObjectFunction(sql);
  const sqlite = isSqlite(sql);
  const jsonArray = sqlite ? sql`json_array` : sql`jsonb_build_array`;
  const contentType = sqlite ? sql`json_type(c.result,'$.content')` : sql`jsonb_typeof(c.result->'content')`;
  const common = sql`'error', substr(c.result->>'error',1,512), 'status', substr(c.result->>'status',1,64)`;
  const decision = sql`${jsonObject}(${common}, 'isError', c.result->'isError')`;

  const connector = sql`${jsonObject}(${common}, 'isError', c.result->'isError',
    'content', ${jsonArray}(${jsonObject}('type', c.result->'content'->0->>'type',
      'text', substr(c.result->'content'->0->>'text',1,512))),
    'structuredContent', ${jsonObject}('status', substr(c.result->'structuredContent'->>'status',1,64)))`;

  // Only these platform fields participate in the receipt checks above. Preserve their JSON types in both stores.
  const fields = [...projectedFields].map((field) => {
    const key = sql.literal(`'${field}'`);

    return sql`${key}, c.result->${key}`;
  });

  return sql`CASE
    WHEN c.tool->>'source'='mcp' AND ${contentType}='array' THEN ${connector}
    WHEN c.tool->>'source'='mcp' OR c.tool->>'readOnly'=${sqlite ? sql`1` : sql`'true'`} THEN ${decision}
    ELSE ${jsonObject}(${common}, ${sql.csv(fields)}) END`;
}

// Durable error receipts from connector dispatch, restart recovery and subscription posts.
const uncertainWrite = /\boutcome (?:may be |is )?unknown\b|\bdelivery could not be confirmed\b/i;

/** Report only the effect established by the admitted tool's receipt. A completed call can still await approval. */
export function classifyBotOperation(tool: OperationTool, status: string, result: ToolResult): BotOperationOutcome {
  if (status !== "completed") return "unknown";
  const r = isResultObject(result) ? result : {};
  const blocks = r["content"];
  const first = Array.isArray(blocks) ? blocks[0] : undefined;
  const text = isResultObject(first) && first["type"] === "text" ? first["text"] : undefined;
  const error = r["error"];

  if (error != null || (tool.source === "mcp" && r["isError"] === true)) {
    const message = error ?? text;

    if (
      tool.source === "platform" &&
      tool.name === "use_desktop" &&
      (message === desktopError.uncertain || message === desktopError.timeout)
    )
      return "unknown";

    const unconfirmed =
      Predicate.isString(message) && (uncertainWrite.test(message) || message === mcpResultTooLarge.content[0]!.text);

    return !tool.readOnly && unconfirmed ? "unknown" : "failed";
  }

  // Parked and discarded are gateway decisions outside the MCP response envelope.
  if (!Array.isArray(blocks)) {
    if (r["status"] === "parked") return "parked";

    if (r["status"] === "discarded" || r["status"] === "changes_requested") return "denied";
  }

  if (tool.readOnly) return "read";

  if (tool.source === "platform")
    return platformReceipts.find((rule) => rule.names.includes(tool.name) && rule.matches(r))?.outcome ?? "unknown";

  if (tool.source === "mcp" && Array.isArray(blocks)) {
    if (tool.remoteName === SLACK_EDIT_ACTION && text === "Edited the Slack message.") return "performed";

    if (tool.remoteName === SLACK_POST_ACTION && Predicate.isString(text) && slackConfirmation.test(text))
      return "performed";
    const receipt = r["structuredContent"];

    if (isResultObject(receipt) && receipt["status"] === "accepted") return "accepted";
  }

  return "unknown";
}
