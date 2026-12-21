import { create } from "@bufbuild/protobuf";
import { ui, type CommandResult } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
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
  reload: () => Promise<AgentToolRow>,
  signal?: AbortSignal,
) {
  const { operation, expectedDesktopGrantRevision: desktop, expectedBotGrantRevision: automation } = request;

  if (!operation) throw new ConnectError("choose an automation operation", Code.InvalidArgument);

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
    const authorize = (current: AgentToolRow) => authorizeOperation(current, operation, desktop, connection, options);
    authorize(row);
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

  validateAgentToolOutput(operation.operation, result.agentTool);

  return create(ui.RunAgentToolResponseSchema, { result: result.agentTool });
}
