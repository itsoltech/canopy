import { create } from "@bufbuild/protobuf";
import { AgentTool, ui, type CommandResult } from "@canopy/contracts";
import { REMOTE_DESKTOP_MCP_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { desktopMcpCall, requiresDesktopMcp } from "../desktop-command.ts";
import { directDesktopSession, type DesktopDispatch } from "./desktop-dispatch.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { reservedBotSession, type BotToolSessions } from "./agent-tool-bot.ts";
import { authorizeOperation, type AgentToolRow } from "./agent-tool-rows.ts";
import { validateAgentToolOperation, validateAgentToolOutput } from "./agent-tools-validation.ts";
import type { AgentToolsOptions } from "./agent-tools.ts";

export async function runWorkerOperation(
  request: ui.RunAgentToolRequest,
  row: AgentToolRow,
  connection: WorkerConnection,
  options: AgentToolsOptions,
  sessions: BotToolSessions,
  desktops: DesktopDispatch,
  reload: () => Promise<AgentToolRow>,
  signal?: AbortSignal,
) {
  const { operation, expectedDesktopGrantRevision: desktop, expectedBotGrantRevision: automation } = request;

  if (!operation) throw new ConnectError("choose an automation operation", Code.InvalidArgument);

  const direct = operation.tool === AgentTool.DESKTOP && directDesktopSession(operation.session);

  if (
    direct !== Boolean(desktop) ||
    (request.useDesktopMcp && !direct) ||
    (operation.desktopMcp && !request.useDesktopMcp)
  )
    throw new ConnectError("Choose a current Desktop grant and session.", Code.PermissionDenied);

  const send = () => {
    signal?.throwIfAborted();

    return connection.sendCommand(
      { case: "runAgentTool", value: operation },
      90_000,
      undefined,
      undefined,
      undefined,
      signal,
    );
  };

  let result: CommandResult | undefined;

  if (automation && !desktop) {
    result = await sessions.run(row, connection, operation, automation, reload, send);

    if (!result) return create(ui.RunAgentToolResponseSchema, { result: { operation: "release" } });
  } else {
    if (reservedBotSession(operation.session) || automation)
      throw new ConnectError("Choose the matching bot automation grant.", Code.PermissionDenied);
    validateAgentToolOperation(operation);

    if (
      request.useDesktopMcp &&
      (requiresDesktopMcp(operation, connection.hello.host?.os) ||
        connection.hello.capabilities.includes(REMOTE_DESKTOP_MCP_CAPABILITY))
    ) {
      const result = await desktops.run(operation, desktop, row, connection, options, reload, signal);

      return create(ui.RunAgentToolResponseSchema, { result });
    }

    // Older links may send aliases directly, without the originating gateway's validation.
    if (direct) desktopMcpCall(operation);
    const authorize = (current: AgentToolRow) => authorizeOperation(current, operation, desktop, connection, options);
    authorize(row);

    if (direct && requiresDesktopMcp(operation, connection.hello.host?.os))
      throw new ConnectError(
        "Update Canopy on both computers before using this desktop action.",
        Code.FailedPrecondition,
      );
    // A grant can change while the target link is backpressured. Recheck at actual dispatch.
    result = desktop
      ? await connection.sendAdmittedCommand(
          { case: "runAgentTool", value: operation },
          90_000,
          Bun.randomUUIDv7(),
          async () => authorize(await reload()),
          signal,
        )
      : await send();

    if (desktop) authorize(await reload());
  }

  if (!result.ok || !result.agentTool)
    throw new ConnectError(
      automation
        ? "The automation operation failed."
        : result.errorMessage || result.errorCode || "automation operation failed",
      Code.FailedPrecondition,
    );

  validateAgentToolOutput(operation, result.agentTool);

  return create(ui.RunAgentToolResponseSchema, { result: result.agentTool });
}
