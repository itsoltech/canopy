import type { JsonObject } from "@canopy/domain";
import type { ToolSpec } from "./types.ts";

/** Explicit owner decisions only. These tools cannot be covered by a standing rule or full auto. */
export const ALWAYS_ASK_TOOLS = new Set([
  "create_bot",
  "add_connector",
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

  if (tool.sourceSlackReply || ALWAYS_ASK_TOOLS.has(tool.name) || tool.name === "ask_user") return true;

  if (tool.name === "start_thread" && args["pool_id"] !== undefined) return true;

  if (tool.name === "update_self")
    return ["model", "effort", "provider", "provider_instance", "approval_policy", "thread_permission", "rules"].some(
      (key) => Object.hasOwn(args, key),
    );

  return tool.name === "update_settings" && args["thread_defaults"] !== undefined;
}
