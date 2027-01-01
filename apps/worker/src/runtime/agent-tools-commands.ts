import type { Command } from "@canopy/contracts";
import { AgentToolRefused } from "../agent-tools/index.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "./host-context.ts";
import { CommandError, type CommandOutput } from "./host-types.ts";

type AgentToolsCommand = Extract<Command["kind"], { case: "installAgentTool" | "probeAgentTools" | "runAgentTool" }>;

/** Transient local operations never enter the command journal or durable outbox. */
export async function agentToolsCommand(
  ctx: HostContext,
  command: AgentToolsCommand,
  commandId: string,
  link?: GatewayLink,
): Promise<CommandOutput> {
  try {
    if (command.case === "probeAgentTools") return { agentTools: await ctx.state.agentTools.probe() };

    if (command.case === "runAgentTool") {
      const { state } = ctx;
      const { value } = command;

      // Older gateways do not understand desktopError. Reject tunneled fields at the command boundary.
      if (value.desktopMcp && value.operation !== "mcp" && value.operation !== "catalog")
        throw new CommandError("INVALID_DESKTOP_OPERATION", "Unsupported Desktop operation.", false);

      if (value.desktopMcp || value.operation === "cancel-desktop") {
        const live = () => state.link === link && !state.shuttingDown && !state.closing;

        return { agentTool: await state.agentTools.remoteDesktops.run(value, commandId, link, live) };
      }

      return { agentTool: await state.agentTools.run(value) };
    }

    await ctx.state.agentTools.install(command.value);

    return {};
  } catch (error) {
    if (error instanceof AgentToolRefused) throw new CommandError(error.code, error.message, false);
    throw error;
  }
}
