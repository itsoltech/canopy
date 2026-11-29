import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS, ACP_REGISTRY_LIST_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { isUuid } from "@canopy/domain/humanize";
import { ACP_THREADS_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError, createContextKey, type HandlerContext } from "@connectrpc/connect";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { mobileIdentity } from "../core/mobile-devices.ts";
import { workerGuard } from "../core/worker-administration.ts";
import type { CommandInit } from "../worker-link/index.ts";
import { serviceIdentity } from "./auth.ts";
import type { UiHandlers } from "./ui-service.ts";

/** Set by the worker's home after an authenticated peer passes its configuration and ownership checks. */
export const linkedWorkerSetting = createContextKey(false);

export function softwareOwner(core: GatewayCore, context: HandlerContext) {
  const owner = core[coreState].options.userId;

  return context.values.get(serviceIdentity) ||
    context.values.get(mobileIdentity)?.userId === owner ||
    context.values.get(linkedWorkerSetting)
    ? owner
    : undefined;
}

export function requireSoftwareOwner(core: GatewayCore, context: HandlerContext, action: string) {
  const owner = softwareOwner(core, context);

  if (!owner) throw new ConnectError(`Use a paired device or web session to ${action}.`, Code.PermissionDenied);

  return owner;
}

type RegistryCommand = Extract<CommandInit, { case: "listAcpRegistryAgents" | "installAcpRegistryAgent" }>;

async function registryCommand(core: GatewayCore, workerId: string, command: RegistryCommand, context: HandlerContext) {
  const owner = requireSoftwareOwner(core, context, "access the ACP registry");

  if (!isUuid(workerId) || !(await coreRun(core, (s) => s.ownsWorker(workerId, owner))))
    throw new ConnectError("Computer not found. Choose one of your computers.", Code.NotFound);

  if (command.case === "installAcpRegistryAgent" && (!command.value.agentId?.trim() || !command.value.version?.trim()))
    throw new ConnectError("Choose an agent and version from the ACP registry.", Code.InvalidArgument);

  const connection = core.link.connections.get(workerId);

  if (!connection?.isOpen) throw new ConnectError("The worker is offline. Reconnect and retry.", Code.Unavailable);

  if (!connection.hello.capabilities.includes(ACP_THREADS_CAPABILITY))
    throw new ConnectError("Update this worker to use the ACP registry.", Code.FailedPrecondition);

  const { signal } = context;

  if (signal.aborted) throw ConnectError.from(signal.reason, Code.Canceled);
  const commandId = Bun.randomUUIDv7();

  const timeout =
    command.case === "listAcpRegistryAgents" ? ACP_REGISTRY_LIST_TIMEOUT_MS : ACP_REGISTRY_INSTALL_TIMEOUT_MS;

  try {
    const result = await connection.sendCommand(command, timeout, commandId, undefined, undefined, signal);

    if (!result.ok)
      throw new ConnectError(result.errorMessage || "The ACP registry request failed.", Code.FailedPrecondition);

    return result;
  } catch (cause) {
    const error = signal.aborted ? ConnectError.from(signal.reason, Code.Canceled) : ConnectError.from(cause);

    // Cancel on the exact link that received the request. A reconnect must never repeat an installation.
    if (connection.isOpen && (signal.aborted || error.code === Code.DeadlineExceeded))
      void connection.sendCommand({ case: "cancelAcpRegistryRequest", value: { commandId } }, 5_000).catch(() => {});

    throw error;
  }
}

export function acpRegistryHandlers(
  core: GatewayCore,
): Pick<UiHandlers, "listAcpRegistryAgents" | "installAcpRegistryAgent"> {
  return {
    listAcpRegistryAgents: (r, context) =>
      workerGuard(async () => {
        const result = await registryCommand(
          core,
          r.workerId,
          { case: "listAcpRegistryAgents", value: { query: r.query } },
          context,
        );

        return create(ui.ListAcpRegistryAgentsResponseSchema, { agents: result.acpRegistryAgents });
      }),
    installAcpRegistryAgent: (r, context) =>
      workerGuard(async () => {
        const result = await registryCommand(
          core,
          r.workerId,
          { case: "installAcpRegistryAgent", value: { agentId: r.agentId, version: r.version } },
          context,
        );

        const agent = result.installedAcpAgent;

        if (!agent?.executablePath || agent.env.some((v) => v.secret))
          throw new ConnectError("The worker returned an invalid ACP installation.", Code.FailedPrecondition);

        return agent;
      }),
  };
}
