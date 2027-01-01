import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, RunAgentToolSchema, type RunAgentTool } from "@canopy/contracts";
import { desktopUpdateRequired } from "@canopy/domain/remote-desktop-errors";
import { DESKTOP_LOCKED_USE_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { desktopMcpCall } from "../desktop-command.ts";
import { isUuid } from "../store/uuid.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { authorizeOperation, type AgentToolRow } from "./agent-tool-rows.ts";
import { validateAgentToolOutput } from "./agent-tools-validation.ts";
import type { AgentToolsOptions } from "./agent-tools.ts";

export function directDesktopSession(session: string) {
  return (
    (session.startsWith("bot-") && isUuid(session.slice(4))) ||
    (session.startsWith("remote-") && isUuid(session.slice(7)))
  );
}

// Keep a cancellation bound to one command on one connection. It can stop a queued
// call or foreground fallback, but never recall a key already sent to the OS.
function cancel(connection: WorkerConnection, session: string, commandId: string) {
  if (!connection.isOpen) return;
  void connection
    .sendCommand(
      {
        case: "runAgentTool",
        value: { tool: AgentTool.DESKTOP, operation: "cancel-desktop", session, target: commandId },
      },
      5_000,
    )
    .catch(() => undefined);
}

export class DesktopDispatch {
  readonly #active = new Map<string, Set<AbortController>>();

  revoke(worker: string) {
    for (const controller of this.#active.get(worker) ?? [])
      controller.abort(new ConnectError("Desktop access changed. Request access again.", Code.PermissionDenied));
  }

  async run(
    operation: RunAgentTool,
    revision: string,
    row: AgentToolRow,
    connection: WorkerConnection,
    options: AgentToolsOptions,
    reload: () => Promise<AgentToolRow>,
    signal?: AbortSignal,
  ) {
    const authorize = (current: AgentToolRow) => authorizeOperation(current, operation, revision, connection, options);
    authorize(row);
    const capabilities = connection.hello.capabilities;

    if (!capabilities.includes(REMOTE_DESKTOP_MCP_CAPABILITY))
      return create(AgentToolOutputSchema, { operation: operation.operation, desktopError: desktopUpdateRequired });

    const { tool, session } = operation;
    const call = desktopMcpCall(operation);

    // Both privileges come exclusively from the target installation. Their
    // revisions are checked again at WorkerLink admission and before publishing.
    const command = create(RunAgentToolSchema, {
      tool,
      session,
      operation: operation.operation === "catalog" ? "catalog" : "mcp",
      desktopMcp: {
        name: call.name,
        argumentsJson: call.argumentsJson,
        grantRevision: revision,
        allowPhysicalInput: row.physicalInput,
        allowLockedUse: Boolean(row.lockedGrant) && capabilities.includes(DESKTOP_LOCKED_USE_CAPABILITY),
      },
    });

    const id = Bun.randomUUIDv7();
    const controller = new AbortController();
    const active = this.#active.get(row.id) ?? new Set<AbortController>();
    this.#active.set(row.id, active);
    active.add(controller);
    const lifetime = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    let admitted = false;

    try {
      const result = await connection.sendAdmittedCommand(
        { case: "runAgentTool", value: command },
        90_000,
        id,
        async () => {
          authorize(await reload());
          lifetime.throwIfAborted();
          admitted = true;
        },
        lifetime,
      );

      admitted = false;
      authorize(await reload());
      lifetime.throwIfAborted();

      if (!result.ok || !result.agentTool)
        throw new ConnectError("The Desktop action could not be confirmed.", Code.FailedPrecondition);
      const output = result.agentTool;
      validateAgentToolOutput(command, output);

      return { ...output, operation: operation.operation };
    } finally {
      if (admitted) cancel(connection, session, id);
      active.delete(controller);

      if (!active.size) this.#active.delete(row.id);
    }
  }
}
