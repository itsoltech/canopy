import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, ui, type AgentToolOutput, type RunAgentTool } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { desktopUpdateRequired } from "@canopy/domain/remote-desktop-errors";
import { Code, ConnectError, createHandlerContext } from "@connectrpc/connect";
import { sendWorkerSetting } from "../api/routed-workers.ts";
import { peerOf } from "../api/routed-home.ts";
import { linkedMessage } from "../computers/remote.ts";
import { requiresDesktopMcp } from "../desktop-command.ts";
import { isUuid } from "../store/uuid.ts";
import { agentToolWorkerId, validateAgentToolOperation, validateAgentToolOutput } from "./agent-tools-validation.ts";
import { validateBotOperation } from "./agent-tool-bot.ts";
import type { GatewayCore } from "./core.ts";

async function linkedDesktopMcp(core: GatewayCore, ref: string) {
  // A qualified worker carries only the short node reference, whereas live
  // capabilities belong to the authenticated peer's full identity.
  const peer = await peerOf(core, ref);

  return core.computers?.supportsDesktopMcp(peer) ?? false;
}

async function legacyDesktopAllowed(core: GatewayCore, workerId: string, operation: RunAgentTool) {
  if (operation.desktopMcp) return false;

  if (!requiresDesktopMcp(operation)) return true;

  // An old peer cannot enforce Linux-specific checks. Only use the live, owner-scoped worker identity.
  const { workers } = await core.linkedAgents.overview("thread-desktop", workerId);
  const target = workers.find((worker) => worker.id === workerId && worker.online);

  return !requiresDesktopMcp(operation, target?.os);
}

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

  // Old peers never receive a new action. In particular a lost response must
  // never cause a retry over the legacy transport.
  const useDesktopMcp = desktop && (!node || (await linkedDesktopMcp(core, node)));

  if (desktop && !useDesktopMcp && !(await legacyDesktopAllowed(core, workerId, operation)))
    return create(AgentToolOutputSchema, { operation: operation.operation, desktopError: desktopUpdateRequired });

  const request = create(ui.RunAgentToolRequestSchema, {
    workerId,
    useDesktopMcp,
    ...(desktop ? { expectedDesktopGrantRevision: revision } : { expectedBotGrantRevision: revision }),
    operation: {
      tool,
      operation: operation.operation,
      session,
      app,
      windowId,
      target,
      value,
      platform,
      deviceId,
      ...(operation.desktopMcp && { desktopMcp: operation.desktopMcp }),
    },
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
    validateAgentToolOutput(operation, result);

    return result;
  } finally {
    context.abort();
  }
}
