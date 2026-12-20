import { isEntityId } from "@canopy/domain/computers";
import { Invalid } from "../store/errors.ts";
import { Schema } from "effect";
import { object, providerSchema, str } from "./tools/shared.ts";
import { desktopChoice } from "./desktop-approval.ts";
import { runDatabase } from "../database-runner.ts";
import type { BotRuntimeOptions } from "./runtime-options.ts";
import type { BotMemoryAccess } from "./memory.ts";
import type { bots } from "@canopy/contracts";
import type { BotTurn, ToolCall, ToolSpec } from "./types.ts";

const fields = { worker_id: str, provider: providerSchema, provider_instance: str, prompt: str };

const desktopTool: ToolSpec = {
  source: "platform",
  name: "use_desktop",
  description:
    "Use an app, open document, spreadsheet or the owner's personal browser on their computer through Agent Desktop. The remote agent can inspect the window without a file upload or connector. From list_workers copy the chosen computer’s id as worker_id. Use an enabled, available instance on that computer, with its provider in lowercase and id as provider_instance. Call this directly without list_projects or project access. Canopy selects a fresh task directory automatically. Describe the exact window, task and limits in prompt. Canopy checks consent. Wait for the agent's report.",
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
    workspace_id: Schema.optionalKey(Schema.String),
    provider: Schema.String,
    provider_instance: Schema.String,
    prompt: Schema.String,
  }),
);

// Resolve the shortcut before planning. One call ID, receipt and approval path for both spellings.
export async function resolveDesktopShortcut(
  request: ToolCall,
  tools: readonly ToolSpec[],
  options: BotRuntimeOptions,
  turn: BotTurn,
): Promise<ToolCall> {
  if (request.name !== desktopTool.name || !tools.some((t) => t.source === "platform" && t.name === request.name))
    return request;

  // Previously issued requests can still carry an explicit workspace. Never replace that binding.
  const input = request.arguments;

  if (!args(input) || Object.keys(input).some((key) => key !== "workspace_id" && !Object.hasOwn(fields, key)))
    throw new Invalid("Use only worker_id, provider, provider_instance and prompt.");

  if (!isEntityId(input.worker_id)) throw new Invalid("Copy the selected computer’s id from list_workers.");
  const workspace = input.workspace_id ?? (await options.desktopWorkspace?.(turn, request.id, input.worker_id));

  if (!workspace) throw new Invalid("Desktop access is unavailable on the selected computer.");

  return {
    id: request.id,
    name: "start_thread",
    arguments: { ...input, workspace_id: workspace, project_id: "scratch", required_agent_tool: "desktop" },
  };
}
