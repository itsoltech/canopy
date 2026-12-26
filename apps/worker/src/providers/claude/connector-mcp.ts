import { ASK_ADVISOR } from "../advisor-tool.ts";
import type { McpServerConfig, Query } from "@anthropic-ai/claude-agent-sdk";
import type { ConnectorTool } from "@canopy/contracts";
import { connectorSessionCatalog } from "@canopy/domain/connector-session";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { threadMemoryTools } from "../memory-tools.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { THREAD_SHELL } from "../thread-shell-tool.ts";
import type { ClaudeToolFlags } from "./bus.ts";
import { BUS_SERVER } from "./mapping.ts";

type ConnectorQuery = Pick<Query, "setMcpServers" | "mcpServerStatus">;

function toolNames(tools: readonly ConnectorTool[], flags: ClaudeToolFlags) {
  return [
    ...threadMemoryTools(flags.enableMemory).map((t) => t.name),
    ...(flags.enableThreadShell ? [THREAD_SHELL] : []),
    ...(flags.enableSshShell ? [SSH_SHELL] : []),
    ...(flags.enableAdvisor ? [ASK_ADVISOR] : []),
    ...(flags.enablePluginProposal ? [PLUGIN_PROPOSAL_TOOL] : []),
    ...tools.map((t) => t.name),
    ...(flags.enableWorktreeSwitch ? ["switch_worktree"] : []),
    ...(flags.hasDelegatingBot ? ["message_delegating_bot"] : []),
  ];
}

const catalogKey = (tools: readonly ConnectorTool[], revision: string, flags: ClaudeToolFlags) =>
  JSON.stringify([connectorSessionCatalog(tools), revision, flags]);

/** SDK replacement preserves the query; native CLI attachment completes asynchronously. */
export function claudeConnectorRefresh(
  query: ConnectorQuery,
  initial: readonly ConnectorTool[],
  servers: (tools: readonly ConnectorTool[], flags: ClaudeToolFlags) => Record<string, McpServerConfig>,
  initialRevision: string,
  initialFlags: ClaudeToolFlags,
) {
  let catalog: string | undefined = catalogKey(initial, initialRevision, initialFlags);
  let previous = toolNames(initial, initialFlags);

  return async (tools: readonly ConnectorTool[], revision: string, flags: ClaudeToolFlags) => {
    const next = catalogKey(tools, revision, flags);
    const names = toolNames(tools, flags);
    const changed = catalog !== next;
    catalog = undefined;

    for (const retry of [false, true]) {
      try {
        if ((changed || retry) && !(await replaceCanopyServer(query, servers(tools, flags)))) continue;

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
