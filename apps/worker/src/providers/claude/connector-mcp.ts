import { ASK_ADVISOR } from "../advisor-tool.ts";
import type { McpServerConfig, Query } from "@anthropic-ai/claude-agent-sdk";
import type { ConnectorTool } from "@canopy/contracts";
import { connectorSessionCatalog } from "@canopy/domain/connector-session";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { threadMemoryTools } from "../memory-tools.ts";
import { BUS_SERVER } from "./mapping.ts";

type ConnectorQuery = Pick<Query, "setMcpServers" | "mcpServerStatus">;

/** SDK replacement preserves the query; native CLI attachment completes asynchronously. */
export function claudeConnectorRefresh(
  query: ConnectorQuery,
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
    const changed = catalog !== next;
    catalog = undefined;

    for (const retry of [false, true]) {
      try {
        if ((changed || retry) && !(await replaceCanopyServer(query, servers(tools)))) continue;

        const readiness = await waitForConnectorTools(query, names, previous);

        if (readiness === "blocked") break;

        if (readiness === "ready") {
          catalog = next;
          previous = names;

          return;
        }
      } catch (error) {
        if (retry) throw error;
      }
    }

    throw new Error("Claude could not load connector tools");
  };
}

async function replaceCanopyServer(query: ConnectorQuery, servers: Record<string, McpServerConfig>) {
  // SDK 0.3.316 retains a same-name instance. Keep the independent HTTP automation servers registered.
  const { [BUS_SERVER]: _canopy, ...automation } = servers;
  const removal = await query.setMcpServers(automation);

  if (removal.errors[BUS_SERVER] !== undefined) return false;
  const attachment = await query.setMcpServers(servers);

  return attachment.errors[BUS_SERVER] === undefined;
}

async function waitForConnectorTools(query: ConnectorQuery, names: readonly string[], previous: readonly string[]) {
  const deadline = performance.now() + 15_000;

  for (;;) {
    const status = (await query.mcpServerStatus()).find((server) => server.name === BUS_SERVER);
    const available = new Set(status?.tools?.map((tool) => tool.name.replace(/^mcp__canopy__/, "")));

    if (
      status?.status === "connected" &&
      names.every((name) => available.has(name)) &&
      previous.every((name) => names.includes(name) || !available.has(name))
    )
      return "ready";

    if (status?.status === "disabled" || status?.status === "needs-auth") return "blocked";

    if (status?.status === "failed" || performance.now() >= deadline) return "retry";

    await Bun.sleep(50);
  }
}
