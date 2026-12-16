import { AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { AgentTool, type AgentToolCall } from "@canopy/contracts";
import { browserAutomation, browserBusCall } from "@canopy/domain";
import { isUuid } from "../store/uuid.ts";
import { threadToolRestrictions } from "../store/browser-only.ts";
import { parseAutomationArguments } from "./agent-tools-validation.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export function browserSessionSupported(capabilities?: readonly string[]) {
  return capabilities?.includes(BROWSER_ONLY_CAPABILITY) && capabilities.includes(AGENT_BROWSER_HANDOFF_CAPABILITY);
}

// Look up the durable grant before routing to connectors, devices, memory or the agent bus.
// The regular tool-specific checks still decide whether the live turn can use the tool.
export async function threadToolRefusal(core: GatewayCore, call: AgentToolCall) {
  if (call.botId || !isUuid(call.threadId) || call.cancelled) return "";
  const { actions, options } = core[coreState];

  const access = await actions.run(
    threadToolRestrictions(options.userId, call.threadId.toLowerCase(), isUuid(call.turnId) ? call.turnId : null),
  );

  if (access?.stopped) return "The owner stopped this delegated task.";

  const refusal =
    "This browser-only session allows web navigation, a browser handoff and a text report to the delegating bot.";

  if (!access?.restricted) return "";

  if (call.toolName === "lease_vault_login" && !call.connectorAccountId) return "";

  if (call.toolName !== "authorize_local_automation" || call.connectorAccountId)
    return browserBusCall(call) ? "" : refusal;

  try {
    const { args, input } = parseAutomationArguments(call.argumentsJson);

    return args.tool !== AgentTool.BROWSER || !!args.elevationId || !browserAutomation(call.threadId, args.name, input)
      ? refusal
      : "";
  } catch {
    return refusal;
  }
}
