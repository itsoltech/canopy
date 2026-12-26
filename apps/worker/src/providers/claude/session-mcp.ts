import type { ClaudeShellGuard } from "./shell-access.ts";
import { scopedMedia, type ThreadMediaOptions } from "../mcp-media.ts";
import { advisorEnabled, advisorToolAllowed } from "../advisor-tool.ts";
import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { claudeConnectorRefresh } from "./connector-mcp.ts";
import type { ConnectorTool } from "@canopy/contracts";
import type { ThreadShellSpec } from "../thread-shell-tool.ts";
import { automationMcp, automationMcpKey, type AutomationMcpOptions } from "../local-automation.ts";
import { CLAUDE_VIEW_IMAGE_TOOL, claudeBusServer, claudeBusToolNames, type ClaudeToolFlags } from "./bus.ts";
import { BUS_SERVER } from "./mapping.ts";
import { callKey } from "./session-io.ts";

function toolFlags(spec: ThreadShellSpec, allowShell: boolean): ClaudeToolFlags {
  return {
    enableMemory: spec.enableMemory,
    enableThreadShell: allowShell && Boolean(spec.enableThreadShell),
    enableSshShell: allowShell && Boolean(spec.enableSshShell),
    enableAdvisor: advisorEnabled(spec) && advisorToolAllowed(spec),
    enableWorktreeSwitch: spec.enableAgentBus && spec.enableWorktreeSwitch,
    enablePluginProposal: spec.enableAgentBus && spec.enablePluginProposal,
    hasDelegatingBot: spec.enableAgentBus && spec.hasDelegatingBot,
  };
}

/** Keeps the thread's local automation bridge aligned with each gateway-authorized turn snapshot. */
export function claudeSessionMcp(
  options: AutomationMcpOptions & ThreadMediaOptions,
  spec: ThreadShellSpec,
  turnId: () => string,
  calls: Map<string, string[]>,
  shell?: ClaudeShellGuard,
) {
  const allowed = () => shell?.allowed ?? true;
  const initial = toolFlags(spec, allowed());
  let automationKey = automationMcpKey(spec);
  let automation = automationMcp(options, spec, turnId);

  const servers = (tools: readonly ConnectorTool[], flags = initial) => ({
    [BUS_SERVER]: claudeBusServer({
      threadId: spec.threadId,
      depth: spec.depth,
      ...flags,
      agentBus: spec.enableAgentBus,
      connectorTools: tools,
      turnId,
      toolUseId: (tool, args) => calls.get(callKey(tool, args))?.shift(),
      callTool: (call, signal) => options.callTool(call, signal, undefined, shell?.admit(call)),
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
        ? claudeBusToolNames(
            spec.depth,
            initial.hasDelegatingBot,
            initial.enableWorktreeSwitch,
            initial.enablePluginProposal,
          )
        : []),
      ...(options.viewImage ? [CLAUDE_VIEW_IMAGE_TOOL] : []),
      `mcp__${BUS_SERVER}__*`,
      ...["agent_browser", "agent_desktop", "agent_remote_desktop", "agent_device"].map((name) => `mcp__${name}__*`),
    ],
    refreshFor(query: Query) {
      const refresh = claudeConnectorRefresh(query, spec.connectorTools, servers, automationKey, initial);

      return async (current: ThreadShellSpec) => {
        const next = automationMcpKey(current);

        if (automationKey !== next) {
          await automation?.close();
          automation = automationMcp(options, current, turnId);
          automationKey = next;
        }

        await refresh(current.connectorTools, automationKey, toolFlags(current, allowed()));
      };
    },
    close: async () => {
      await automation?.close();
    },
  };
}
