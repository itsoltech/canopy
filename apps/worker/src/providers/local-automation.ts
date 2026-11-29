import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentTool,
  AgentToolCallSchema,
  type AgentToolCall,
  type AgentToolResult,
  type ThreadSpec,
} from "@canopy/contracts";
import { createLocalAutomationMcp, type McpToolsListed } from "../agent-tools-mcp/index.ts";
import { routedDeviceMcp } from "../agent-tools-mcp/remote-device.ts";
import { toolEnvironment } from "../agent-tools/paths.ts";
import type { LocalAgentToolMcpServer } from "../agent-tools/index.ts";
import { loginLeaser } from "./login-lease.ts";

export interface AutomationMcpOptions {
  localMcpServers?(
    tools: readonly AgentTool[],
    threadId: string,
    defaults?: ThreadSpec["agentToolDefaults"],
  ): readonly LocalAgentToolMcpServer[];
  /** An admitted automation call receives its live connection's one-way completion reporter. */
  callTool(
    call: AgentToolCall,
    signal?: AbortSignal,
    admitted?: (finish: () => void) => void,
  ): Promise<AgentToolResult>;
}

const toolIds = new Map([
  ["agent_browser", AgentTool.BROWSER],
  ["agent_desktop", AgentTool.DESKTOP],
  ["agent_device", AgentTool.DEVICE],
]);

/** One authenticated bridge per harness session. The subprocess never inherits provider credentials. */
export function automationMcp(
  options: AutomationMcpOptions,
  spec: ThreadSpec,
  turnId: () => string,
  toolsListed?: McpToolsListed,
) {
  const local = spec.remoteDeviceTools
    ? spec.localMcpTools.filter((tool) => tool !== AgentTool.DEVICE)
    : spec.localMcpTools;

  const servers =
    spec.remoteDeviceTools && !local.length
      ? []
      : (options.localMcpServers?.(local, spec.threadId, spec.agentToolDefaults) ?? []);

  if (!servers.length && !spec.remoteDeviceTools) return undefined;

  return createLocalAutomationMcp({
    servers,
    ...(spec.remoteDeviceTools && { routedDevice: routedDeviceMcp(options.callTool, spec, turnId) }),
    ...(toolsListed && { toolsListed }),
    env: servers.length ? toolEnvironment(process.env) : {},
    context: (authorization) => ({ leaseLogin: loginLeaser(options.callTool, spec.threadId, turnId, authorization) }),
    authorize: async (name, toolName, argsJson, signal, authorization) => {
      const tool = toolIds.get(name);
      const turn = turnId();

      if (!tool || !turn) throw new Error("Automation requires an active turn");
      // The gateway lets a login lease refer to this admission by its call ID.
      const callId = authorization;
      let finish: (() => void) | undefined;

      const result = await options.callTool(
        create(AgentToolCallSchema, {
          callId,
          threadId: spec.threadId,
          turnId: turn,
          itemId: callId,
          toolName: "authorize_local_automation",
          argumentsJson: JSON.stringify({ tool, name: toolName, arguments: argsJson }),
          expiresAt: timestampFromDate(new Date(Date.now() + 300_000)),
        }),
        signal,
        (complete) => {
          finish = complete;
        },
      );

      if (result.isError) throw new Error(result.content || "Automation access denied");

      if (turnId() !== turn) {
        finish?.();
        throw new Error("Automation turn ended during authorization");
      }

      return finish;
    },
  });
}

/** Defaults changes refresh the private bridge without resetting native sessions. */
export const automationMcpKey = (spec: ThreadSpec): string =>
  JSON.stringify([spec.localMcpTools, spec.agentToolDefaults, spec.remoteDeviceTools]);
