import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { isMemoryTool } from "@canopy/domain/memory-tools";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { trustedBotRun } from "../messengers/trusted-bot-run.ts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { SKIP_SLACK_REPLY } from "../messengers/provider.ts";
import { SLACK_SUBSCRIPTION_POST_TOOL } from "../messengers/direct-slack-post.ts";
import { TELEGRAM_SUBSCRIPTION_POST_TOOL } from "../messengers/telegram-text.ts";
import { DISCORD_SUBSCRIPTION_POST_TOOL } from "../messengers/discord-text.ts";
import { Invalid, RequestExpired } from "../store/errors.ts";
import { callRows, jsonRows } from "./storage.ts";
import type { BotTurn, StoredCall, ToolSpec } from "./types.ts";

// The default catalog for an external participant who has no owner permissions.
const EXTERNAL_WORK_TOOLS = new Set([
  "list_projects",
  "list_workers",
  "list_provider_instances",
  "list_models",
  "list_threads",
  "get_thread",
  "read_thread",
  "start_thread",
  "send_message",
  "interrupt_thread",
  "rename_thread",
  "regenerate_title",
  "set_goal",
  "list_background_tasks",
  "stop_background_task",
  "read_conversation_history",
  "read_bot_operation",
  "list_attachments",
  BOT_READ_ATTACHMENT_TOOL,
  "list_files",
  "read_file",
  "write_file",
  "delete_file",
  "download_file",
  "send_attachment",
  "ask_user",
  "message_user",
  SKIP_SLACK_REPLY,
]);

const ownerAdministration = new Set([
  "create_bot_group",
  "get_canopy_preference",
  "set_canopy_preference",
  "search_canopy_preferences",
  "save_skill",
  "delete_skill",
  "preview_skill",
]);

export const ownerTools = new Set(["react_to_message", "propose_canopy_theme", PLUGIN_PROPOSAL_TOOL]);

export const messagingTools = new Set([
  "read_conversation_history",
  "read_bot_operation",
  BOT_READ_ATTACHMENT_TOOL,
  "read_slack_channel_history",
  "read_telegram_channel_history",
  "list_messenger_destinations",
  SLACK_SUBSCRIPTION_POST_TOOL,
  TELEGRAM_SUBSCRIPTION_POST_TOOL,
  DISCORD_SUBSCRIPTION_POST_TOOL,
]);

/** Existing source-specific tools still validate the destination and request at their point of use. */
export function ownerToolRequired(turn: BotTurn, tool: ToolSpec) {
  if (tool.ownerAccessRequired) return true;

  if (tool.source === "mcp") return tool.remoteName === SLACK_POST_ACTION;

  if (ownerTools.has(tool.name) || ownerAdministration.has(tool.name)) return true;
  const outside = turn.conversation_id || turn.exchange_id || turn.reply_to_bot_id || turn.remote_recipient_ref;

  // A continuation can have a private reply destination even when its source was external.
  const derived =
    turn.routine_id ||
    /^(?:wakeup|parked|retry|thread|thread-message|thread-question|report):/.test(turn.client_request_id);

  return (
    !!(outside || derived) &&
    !EXTERNAL_WORK_TOOLS.has(tool.name) &&
    !messagingTools.has(tool.name) &&
    !isMemoryTool(tool.name) &&
    tool.name !== "answer_interaction"
  );
}

/** The caller holds the bot and turn locks and passes the persisted turn returned by fenced(). */
export function authorizeToolOrigin(sql: SqlClient.SqlClient, turn: BotTurn, tool: ToolSpec) {
  if (!ownerToolRequired(turn, tool)) return Effect.void;

  return sql`SELECT 1 FROM bot_turns t WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND ${trustedBotRun(sql)}`.pipe(
    Effect.flatMap((rows) =>
      rows.length ? Effect.void : Effect.fail(new Invalid("This action requires owner permissions for this run.")),
    ),
  );
}

export const sameTool = (saved: ToolSpec, current: ToolSpec) =>
  saved.source === current.source &&
  saved.name === current.name &&
  Boolean(saved.sourceSlackReply) === Boolean(current.sourceSlackReply) &&
  saved.serverId === current.serverId &&
  saved.remoteName === current.remoteName;

/** Resolve the original descriptor even when an internal caller prepared a fresh copy. */
export function authorizedStoredCall(sql: SqlClient.SqlClient, turn: BotTurn, call: Pick<StoredCall, "id" | "tool">) {
  return Effect.gen(function* () {
    const [saved] =
      yield* sql<StoredCall>`SELECT * FROM bot_tool_calls WHERE id=${call.id} AND turn_id=${turn.id}`.pipe(
        callRows(sql),
      );

    if (!saved || !sameTool(saved.tool, call.tool)) return yield* Effect.fail(new RequestExpired());

    yield* authorizeToolOrigin(sql, turn, saved.tool);

    return saved;
  });
}

/** Validate requests and delayed owner decisions without loading the call's result. The caller locks the bot and turn. */
export function authorizeStoredTool(sql: SqlClient.SqlClient, turn: BotTurn, callId: string, requested?: ToolSpec) {
  return Effect.gen(function* () {
    const [source] = yield* sql<
      Pick<StoredCall, "tool">
    >`SELECT tool FROM bot_tool_calls WHERE id=${callId} AND turn_id=${turn.id}`.pipe(jsonRows(sql, "tool"));

    if (!source || (requested && !sameTool(source.tool, requested))) return yield* Effect.fail(new RequestExpired());

    yield* authorizeToolOrigin(sql, turn, source.tool);
  });
}
