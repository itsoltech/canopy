import { scopedMedia } from "../mcp-media.ts";
import { advisorEnabled, advisorToolAllowed } from "../advisor-tool.ts";
import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { claudeConnectorRefresh } from "./connector-mcp.ts";
import type { ConnectorTool, ThreadSpec } from "@canopy/contracts";
import { automationMcp, automationMcpKey } from "../local-automation.ts";
import { CLAUDE_VIEW_IMAGE_TOOL, claudeBusServer, claudeBusToolNames } from "./bus.ts";
import { BUS_SERVER } from "./mapping.ts";
import { callKey } from "./session-io.ts";
import type { ClaudeThreadsOptions } from "./thread-types.ts";

/** Keeps the thread's local automation bridge aligned with each gateway-authorized turn snapshot. */
export function claudeSessionMcp(
  options: ClaudeThreadsOptions,
  spec: ThreadSpec,
  turnId: () => string,
  calls: Map<string, string[]>,
) {
  let enableMemory = spec.enableMemory;
  let enableAdvisor = advisorEnabled(spec) && advisorToolAllowed(spec);
  let enableWorktreeSwitch = spec.enableAgentBus && spec.enableWorktreeSwitch;
  let enablePluginProposal = spec.enableAgentBus && spec.enablePluginProposal;
  let automationKey = automationMcpKey(spec);
  let hasDelegatingBot = spec.enableAgentBus && spec.hasDelegatingBot;
  let automation = automationMcp(options, spec, turnId);

  const servers = (tools: readonly ConnectorTool[]) => ({
    [BUS_SERVER]: claudeBusServer({
      threadId: spec.threadId,
      depth: spec.depth,
      hasDelegatingBot,
      enableWorktreeSwitch,
      enablePluginProposal,
      enableMemory,
      enableAdvisor,
      agentBus: spec.enableAgentBus,
      connectorTools: tools,
      turnId,
      toolUseId: (tool, args) => calls.get(callKey(tool, args))?.shift(),
      callTool: options.callTool,
      ...scopedMedia(options, spec.threadId, spec.cwd),
    }),
    ...Object.fromEntries(
      (automation?.servers ?? []).map((server) => [
        server.name,
        {
          type: "http" as const,
          url: server.url,
          headers: server.headers,
          alwaysLoad: true,
          ...(server.timeoutMs && { timeout: server.timeoutMs }),
        },
      ]),
    ),
  });

  return {
    servers,
    allowedTools: [
      ...(spec.enableAgentBus
        ? claudeBusToolNames(spec.depth, hasDelegatingBot, enableWorktreeSwitch, enablePluginProposal)
        : []),
      ...(options.viewImage ? [CLAUDE_VIEW_IMAGE_TOOL] : []),
      `mcp__${BUS_SERVER}__*`,
      ...["agent_browser", "agent_desktop", "agent_remote_desktop", "agent_device"].map((name) => `mcp__${name}__*`),
    ],
    refreshFor(query: Query) {
      const refresh = claudeConnectorRefresh(
        query,
        spec.connectorTools,
        servers,
        automationKey,
        hasDelegatingBot,
        enableMemory,
        enableWorktreeSwitch,
        enableAdvisor,
        enablePluginProposal,
      );

      return async (current: ThreadSpec) => {
        enableMemory = current.enableMemory;
        enableAdvisor = advisorEnabled(current) && advisorToolAllowed(current);
        enableWorktreeSwitch = current.enableAgentBus && current.enableWorktreeSwitch;
        enablePluginProposal = current.enableAgentBus && current.enablePluginProposal;
        const next = automationMcpKey(current);
        hasDelegatingBot = current.enableAgentBus && current.hasDelegatingBot;

        if (automationKey !== next) {
          await automation?.close();
          automation = automationMcp(options, current, turnId);
          automationKey = next;
        }

        await refresh(
          current.connectorTools,
          automationKey,
          hasDelegatingBot,
          enableMemory,
          enableWorktreeSwitch,
          enableAdvisor,
          enablePluginProposal,
        );
      };
    },
    close: async () => {
      await automation?.close();
    },
  };
}
