import type { InitializeResult, McpServer } from "@canopy/acp";
import { workerCommand } from "../../worker-command.ts";

type HttpServer = Extract<McpServer, { type: "http" }>;

/** Stdio is the baseline MCP transport in ACP v1. Preview agents advertise each supported transport. */
export function acpMcpServers(
  info: InitializeResult,
  servers: HttpServer[],
  provider: { kind: string; name: string },
): McpServer[] {
  const capabilities = info.agentCapabilities?.mcpCapabilities;

  if (!servers.length || capabilities?.http) return servers;

  if (provider.kind !== "acp") throw new Error(`Installed ${provider.name} lacks HTTP MCP support`);

  if (info.protocolVersion !== 1 && !capabilities?.stdio)
    throw new Error(`Installed ${provider.name} lacks MCP support for Canopy tools`);

  const [command, ...args] = workerCommand();

  return servers.map(({ name, url, headers }) => {
    const authorization = headers.find((header) => header.name.toLowerCase() === "authorization")?.value;

    if (!authorization) throw new Error("Canopy MCP authorization is unavailable");

    return {
      name,
      command,
      args: [...args, "acp-mcp-stdio"],
      env: [
        { name: "CANOPY_ACP_MCP_URL", value: url },
        { name: "CANOPY_ACP_MCP_AUTH", value: authorization },
      ],
    };
  });
}
