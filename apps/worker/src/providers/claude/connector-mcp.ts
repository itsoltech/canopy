import { ASK_ADVISOR } from "../advisor-tool.ts";
import type { McpServerConfig, Query } from "@anthropic-ai/claude-agent-sdk";
import type { ConnectorTool } from "@canopy/contracts";
import { connectorSessionCatalog } from "@canopy/domain/connector-session";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { threadMemoryTools } from "../memory-tools.ts";
import { BUS_SERVER } from "./mapping.ts";

/** SDK replacement preserves the query; native CLI attachment completes asynchronously. */
export function claudeConnectorRefresh(
  query: Pick<Query, "setMcpServers" | "mcpServerStatus">,
  initial: readonly ConnectorTool[],
  servers: (tools: readonly ConnectorTool[]) => Record<string, McpServerConfig>,
  initialRevision = "",
  initialDelegatingBot = false,
  initialMemory = false,
  initialSwitch = false,
  initialAdvisor = false,
  initialPluginProposal = false,
) {
  let catalog: string | undefined = JSON.stringify([
    connectorSessionCatalog(initial),
    initialRevision,
    initialDelegatingBot,
    initialMemory,
    initialSwitch,
    initialAdvisor,
    initialPluginProposal,
  ]);

  const toolNames = (
    tools: readonly ConnectorTool[],
    delegatingBot: boolean,
    memory: boolean,
    worktreeSwitch: boolean,
    advisor: boolean,
    pluginProposal: boolean,
  ) => [
    ...threadMemoryTools(memory).map((t) => t.name),
    ...(advisor ? [ASK_ADVISOR] : []),
    ...(pluginProposal ? [PLUGIN_PROPOSAL_TOOL] : []),
    ...tools.map((t) => t.name),
    ...(worktreeSwitch ? ["switch_worktree"] : []),
    ...(delegatingBot ? ["message_delegating_bot"] : []),
  ];

  let previous = toolNames(
    initial,
    initialDelegatingBot,
    initialMemory,
    initialSwitch,
    initialAdvisor,
    initialPluginProposal,
  );

  return async (
    tools: readonly ConnectorTool[],
    revision = initialRevision,
    delegatingBot = initialDelegatingBot,
    memory = initialMemory,
    worktreeSwitch = initialSwitch,
    advisor = initialAdvisor,
    pluginProposal = initialPluginProposal,
  ) => {
    const next = JSON.stringify([
      connectorSessionCatalog(tools),
      revision,
      delegatingBot,
      memory,
      worktreeSwitch,
      advisor,
      pluginProposal,
    ]);

    const names = toolNames(tools, delegatingBot, memory, worktreeSwitch, advisor, pluginProposal);

    try {
      if (catalog !== next) {
        // SDK 0.3.316 retains a same-name instance, so remove before registering its replacement.
        catalog = undefined;
        await query.setMcpServers({});
        const result = await query.setMcpServers(servers(tools));

        if (Object.keys(result.errors).length) throw new Error("Claude could not load connector tools");
      }

      const deadline = performance.now() + 15_000;

      for (;;) {
        const status = (await query.mcpServerStatus()).find((s) => s.name === BUS_SERVER);
        const available = new Set(status?.tools?.map((t) => t.name.replace(/^mcp__canopy__/, "")));

        if (
          status?.status === "connected" &&
          names.every((name) => available.has(name)) &&
          previous.every((name) => names.includes(name) || !available.has(name))
        )
          break;

        if (status?.status === "failed" || status?.status === "needs-auth" || performance.now() >= deadline)
          throw new Error("Claude could not load connector tools");
        await Bun.sleep(50);
      }

      catalog = next;
      previous = names;
    } catch (error) {
      catalog = undefined;
      throw error;
    }
  };
}
