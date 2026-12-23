import { create, equals } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, ui } from "@canopy/contracts";
import { AGENT_BROWSER_RESET_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { runDatabase } from "../database-runner.ts";
import { isUuid } from "../store/uuid.ts";
import { agentToolRows, authorizeAgentTool } from "./agent-tool-rows.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

async function resetTarget(core: GatewayCore, threadId: string) {
  const { runtime, userId, instanceId } = core[coreState].options;
  const rows = await runDatabase(runtime, agentToolRows(userId, { threadId }));
  const row = rows.values().next().value;

  if (!row) throw new ConnectError("Open an active thread to reset the browser.", Code.FailedPrecondition);
  const worker = core.link.connections.get(row.id);

  if (!worker?.isOpen || row.instance !== instanceId || row.epoch !== worker.registrationEpoch?.toString())
    throw new ConnectError("Reconnect the thread’s worker to reset the browser.", Code.Unavailable);
  const { capabilities } = worker.hello;

  if (!capabilities.includes("agent_tools_v1") || !capabilities.includes(AGENT_BROWSER_RESET_CAPABILITY))
    throw new ConnectError("Update this worker to reset the browser.", Code.Unimplemented);
  authorizeAgentTool(row, AgentTool.BROWSER);

  return { worker, revision: row.browserGrantRevision };
}

/** Owner-only, live command. Closing a preview neither cancels this RPC nor answers a handoff. */
export async function resetThreadBrowser(
  core: GatewayCore,
  request: ui.ResetThreadBrowserRequest,
  signal: AbortSignal,
) {
  const { threadId, token } = request;

  if (!isUuid(threadId) || (token && !isUuid(token)))
    throw new ConnectError("Invalid browser reset request.", Code.InvalidArgument);
  const { worker, revision } = await resetTarget(core, threadId);

  const recheck = async () => {
    const current = await resetTarget(core, threadId);

    if (worker !== current.worker || revision !== current.revision)
      throw new ConnectError("Browser access changed. Reopen Browser Preview.", Code.PermissionDenied);
  };

  const operation = "reset-browser";

  const result = await worker
    .sendAdmittedCommand(
      { case: "runAgentTool", value: { tool: AgentTool.BROWSER, session: threadId, operation, value: token } },
      30_000,
      Bun.randomUUIDv7(),
      recheck,
      signal,
    )
    .catch(() => {
      throw new ConnectError("Could not confirm the browser reset. Check Browser Preview.", Code.Unavailable);
    });

  const output = result.agentTool;

  if (
    !result.ok ||
    !output ||
    (output.text && (token || !isUuid(output.text))) ||
    !equals(AgentToolOutputSchema, output, create(AgentToolOutputSchema, { operation, text: output.text }))
  )
    throw new ConnectError("Browser reset unavailable. Check Browser Preview.", Code.FailedPrecondition);
  await recheck();

  return create(ui.ResetThreadBrowserResponseSchema, { token: output.text });
}
