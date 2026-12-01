import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Predicate } from "effect";
import type { ToolSpec } from "./types.ts";
import { SLACK_POST_ACTION, slackPostChannel } from "../connectors/slack-post-tool.ts";
import { SLACK_SUBSCRIPTION_POST_TOOL } from "../messengers/direct-slack-post.ts";
import { DISCORD_SUBSCRIPTION_POST_TOOL } from "../messengers/discord-text.ts";
import { TELEGRAM_SUBSCRIPTION_POST_TOOL } from "../messengers/telegram-text.ts";

/** Explicit owner decisions only. These tools cannot be covered by a standing rule or full auto. */
export const ALWAYS_ASK_TOOLS = new Set([
  "create_bot",
  "set_canopy_preference",
  "archive_project",
  "add_workspace",
  "update_workspace",
  "remove_workspace",
  "set_project_defaults",
  "set_instance_worker",
  "set_instance_models",
  "set_thread_model",
  "archive_thread",
  "archive_threads",
  "delete_thread",
  "fork_thread",
  "set_thread_permission",
  "answer_interaction",
  "stop_background_task",
  "cancel_schedule",
]);

export function alwaysAsk(tool: ToolSpec, args: JsonObject): boolean {
  if (tool.source !== "platform") return false;

  if (ALWAYS_ASK_TOOLS.has(tool.name) || tool.name === "ask_user") return true;

  if (tool.name === "update_self")
    return ["model", "effort", "provider", "provider_instance", "approval_policy", "thread_permission", "rules"].some(
      (key) => Object.hasOwn(args, key),
    );

  return tool.name === "update_settings" && args["thread_defaults"] !== undefined;
}

/** The entire allowlist. No arbitrary model tool name becomes a grant. */
const ACTION_LABELS = {
  create_project: "creating projects",
  rename_project: "renaming projects",
  send_message: "messaging threads",
  rename_thread: "renaming threads",
  interrupt_thread: "interrupting threads",
  set_goal: "updating thread goals",
  regenerate_title: "generating thread titles",
  create_schedule: "creating schedules",
  update_schedule: "updating schedules",
  set_schedule_status: "pausing and resuming schedules",
  schedule_wakeup: "scheduling reminders",
  update_settings: "updating text generation settings",
  update_self: "updating the bot’s name, appearance and instructions",
};

/** Choices are built from trusted tool metadata and exact identifiers, never names found in a prompt. */
export function ruleOptions(tool: ToolSpec, args: JsonObject, phrase: string): bots.BotApprovalRule[] {
  if (alwaysAsk(tool, args)) return [];

  const choice = (kind: string, label: string, targetId = "", toolName = "") =>
    create(bots.BotApprovalRuleSchema, { id: Bun.randomUUIDv7(), kind, targetId, toolName, label });

  const text = (key: string) => (Predicate.isString(args[key]) ? args[key] : "");

  if (tool.source === "mcp" && tool.serverId && tool.remoteName) {
    const account = tool.serverName || "this connected account";

    if (tool.remoteName === SLACK_POST_ACTION) {
      const channel = slackPostChannel(args);

      return channel
        ? [choice("slack_post", `posting as Canopy in ${account} (${channel})`, tool.serverId, channel)]
        : [];
    }

    return [
      choice("connector", account, tool.serverId),
      choice("connector", `${account} · ${tool.remoteName}`, tool.serverId, tool.remoteName),
    ];
  }

  if (tool.source !== "platform") return [];

  if (
    [SLACK_SUBSCRIPTION_POST_TOOL, TELEGRAM_SUBSCRIPTION_POST_TOOL, DISCORD_SUBSCRIPTION_POST_TOOL].includes(tool.name)
  ) {
    const account = text("account_id").toLowerCase();
    const channel = text("channel");

    if (!account || !channel) return [];

    if (tool.name === DISCORD_SUBSCRIPTION_POST_TOOL)
      return [choice("discord_post", `posting to Discord channel ${channel}`, account, channel)];

    return tool.name === SLACK_SUBSCRIPTION_POST_TOOL
      ? [choice("slack_post", `posting as Canopy in Slack (${channel})`, account, channel)]
      : [choice("telegram_post", `posting to Telegram chat ${channel}`, account, channel)];
  }

  if (tool.name === "start_thread" && text("project_id"))
    return [
      choice("start_thread", phrase.replace(/^Starting a thread/, "starting threads"), text("project_id")),
      choice("start_thread", "starting threads in any project"),
    ];

  if (tool.name === "send_bot_message" && text("bot_id"))
    return [choice("send_bot_message", phrase.replace(/^Messaging/, "messaging"), text("bot_id"))];
  const label = Object.entries(ACTION_LABELS).find(([name]) => name === tool.name)?.[1];

  return label ? [choice(tool.name, label)] : [];
}

export const matchesRule = (rule: bots.BotApprovalRule, option: bots.BotApprovalRule) =>
  rule.kind === option.kind && rule.targetId === option.targetId && rule.toolName === option.toolName;
