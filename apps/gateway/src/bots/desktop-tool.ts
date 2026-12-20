import { Schema } from "effect";
import { object, providerSchema, str } from "./tools/shared.ts";
import { desktopChoice } from "./desktop-approval.ts";
import { runDatabase } from "../database-runner.ts";
import type { BotRuntimeOptions } from "./runtime-options.ts";
import type { BotMemoryAccess } from "./memory.ts";
import type { bots } from "@canopy/contracts";
import type { BotTurn, ToolCall, ToolSpec } from "./types.ts";

const fields = { worker_id: str, workspace_id: str, provider: providerSchema, provider_instance: str, prompt: str };

const desktopTool: ToolSpec = {
  source: "platform",
  name: "use_desktop",
  description:
    "Use an app, open document, spreadsheet or signed-in tab on the owner's computer through Agent Desktop. The remote agent can inspect the window without a file upload or connector. From list_workers choose a ready desktop and an available provider and instance on it. From list_projects copy its No project workspace_id. Describe the exact window, task and limits in prompt. Canopy checks consent. Wait for the agent's report.",
  parameters: object(fields, Object.keys(fields)),
  dangerous: true,
};

export async function desktopTools(
  options: BotRuntimeOptions,
  config: bots.BotConfiguration,
  turn: BotTurn,
  access: BotMemoryAccess,
) {
  if (config.threadPermission === "read_only" || !access.ownerAccess) return [];

  if (access.ownerInput) return [desktopTool];

  return turn.client_request_id.startsWith("parked:") && (await runDatabase(options.runtime, desktopChoice(turn)))
    ? [desktopTool]
    : [];
}

const args = Schema.is(
  Schema.Struct({
    worker_id: Schema.String,
    workspace_id: Schema.String,
    provider: Schema.String,
    provider_instance: Schema.String,
    prompt: Schema.String,
  }),
);

// Resolve the shortcut before planning. One call ID, receipt and approval path for both spellings.
export function resolveDesktopShortcut(request: ToolCall, tools: readonly ToolSpec[]): ToolCall | undefined {
  if (request.name !== desktopTool.name || !tools.some((t) => t.source === "platform" && t.name === request.name))
    return request;

  if (!args(request.arguments) || Object.keys(request.arguments).some((key) => !Object.hasOwn(fields, key))) return;

  return {
    id: request.id,
    name: "start_thread",
    arguments: { ...request.arguments, project_id: "scratch", required_agent_tool: "desktop" },
  };
}
