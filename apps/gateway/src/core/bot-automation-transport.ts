import { create } from "@bufbuild/protobuf";
import { AgentTool, ui, type AgentToolOutput, type RunAgentTool } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { Code, ConnectError, createHandlerContext } from "@connectrpc/connect";
import { sendWorkerSetting } from "../api/routed-workers.ts";
import { linkedMessage } from "../computers/remote.ts";
import { isUuid } from "../store/uuid.ts";
import { agentToolWorkerId, validateAgentToolOperation, validateAgentToolOutput } from "./agent-tools-validation.ts";
import { validateBotOperation } from "./agent-tool-bot.ts";
import type { GatewayCore } from "./core.ts";

/** The bot home owns consent. RunAgentTool checks the live worker grant on its home for each operation. */
export async function runBotAutomation(
  core: GatewayCore,
  workerId: string,
  operation: RunAgentTool,
  signal: AbortSignal | undefined,
  revision: string,
): Promise<AgentToolOutput> {
  if (
    operation.tool === AgentTool.DESKTOP &&
    (!operation.session.startsWith("bot-") || !isUuid(operation.session.slice(4)))
  )
    throw new ConnectError("Choose a Desktop session for this bot turn.", Code.InvalidArgument);

  return runDirectAutomation(core, workerId, operation, signal, revision);
}

export async function runDirectAutomation(
  core: GatewayCore,
  workerId: string,
  operation: RunAgentTool,
  signal: AbortSignal | undefined,
  revision: string,
): Promise<AgentToolOutput> {
  signal?.throwIfAborted();
  const { id, node } = splitId(workerId);
  agentToolWorkerId(id);
  const { tool, session, app, windowId, target, value, platform, deviceId } = operation;
  const desktop = tool === AgentTool.DESKTOP;

  if (desktop && revision !== "initial" && !isUuid(revision))
    throw new ConnectError("Desktop access needs a current worker grant.", Code.PermissionDenied);

  // Only the fixed, background CLI operations. No thread, MCP defaults or physical input grant.
  const request = create(ui.RunAgentToolRequestSchema, {
    workerId,
    ...(desktop ? { expectedDesktopGrantRevision: revision } : { expectedBotGrantRevision: revision }),
    operation: { tool, operation: operation.operation, session, app, windowId, target, value, platform, deviceId },
  });

  if (desktop) validateAgentToolOperation(request.operation!);
  else validateBotOperation(request.operation!, revision);

  if (!node) return (await core.agentTools.run(request, signal)).result!;

  // Use the same direct link, two-sided configuration checks, deadline and audit as Settings.
  const method = ui.GatewayService.method.runAgentTool;

  const context = createHandlerContext({
    ...(signal && { requestSignal: signal }),
    service: ui.GatewayService,
    method,
    protocolName: "canopy.link",
    requestMethod: "POST",
    url: "",
    requestHeader: new Headers(),
    responseHeader: new Headers(),
    responseTrailer: new Headers(),
  });

  try {
    const response = await sendWorkerSetting(core, method, request, node, context);
    signal?.throwIfAborted();
    const { result } = linkedMessage(ui.RunAgentToolResponseSchema, response);

    if (!result) throw new ConnectError("No automation result from the linked computer.", Code.FailedPrecondition);
    validateAgentToolOutput(operation.operation, result);

    return result;
  } finally {
    context.abort();
  }
}
