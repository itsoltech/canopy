import { AgentTool, type RemoteDeviceCommand } from "@canopy/contracts";
import { validateRemoteDeviceCall } from "@canopy/domain/remote-device-tools";
import { z } from "zod";
import { deviceSelection } from "../agent-tools/device-mcp.ts";
import type { Device } from "../agent-tools/device-pool.ts";
import { toolEnvironment } from "../agent-tools/paths.ts";
import { agentToolSession } from "../agent-tools/scope.ts";
import { bindAutomationCall } from "../agent-tools-mcp/policy.ts";
import { MAX_BYTES } from "../agent-tools-mcp/protocol.ts";
import { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import { redactDeviceArtifactResult, resolveDeviceArtifactArgs } from "../device-artifacts/index.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { CommandError } from "../runtime/host-types.ts";

export const INSTALL_TIMEOUT_MS = 480_000;

export const deviceUncertain = () =>
  new CommandError(
    "REMOTE_DEVICE_OUTCOME_UNKNOWN",
    "The device operation may have completed. Check the device before repeating it.",
    false,
  );

const object = z.record(z.string(), z.json());
const lifecycle = new Set(["devices", "acquire_device", "release_device", "boot", "shutdown"]);

export function deviceResult(data: { device: Device; reserved: true; booted?: boolean } | { released: true }): string {
  return JSON.stringify({ content: [{ type: "text", text: JSON.stringify(data) }] });
}

export function nativeDevice(ctx: HostContext, command: RemoteDeviceCommand) {
  const [descriptor] = ctx.state.agentTools.localMcpServers(
    [AgentTool.DEVICE],
    command.threadId,
    command.agentToolDefaults,
  );

  const session = agentToolSession(command.threadId);

  if (
    !descriptor?.managed ||
    descriptor.scope?.tool !== AgentTool.DEVICE ||
    descriptor.scope.session !== session ||
    descriptor.env?.AGENT_DEVICE_SESSION !== session
  )
    throw new CommandError("REMOTE_DEVICE_UNAVAILABLE", "The pinned Agent Device installation is unavailable.", false);

  const managed = descriptor.managed;

  return new AutomationStdio(
    {
      ...descriptor,
      managed: {
        ...managed,
        async call(params, signal, next, context) {
          // The local DevicePool adapter turns upstream exceptions into MCP error text. A dropped native
          // response after dispatch has an unknown outcome on a remote host.
          let interrupted = false;

          const result = await managed.call(
            params,
            signal,
            (bound, admitted) =>
              next(bound, admitted).catch((cause: Error) => {
                interrupted = true;
                throw cause;
              }),
            context,
          );

          if (interrupted) throw deviceUncertain();

          return result;
        },
      },
    },
    { ...toolEnvironment(ctx.state.options.cliEnv ?? process.env), AGENT_DEVICE_DAEMON_TRANSPORT: "socket" },
    INSTALL_TIMEOUT_MS,
  );
}

export async function runNativeDevice(
  ctx: HostContext,
  link: GatewayLink,
  command: RemoteDeviceCommand,
  device: Device,
  stdio: AutomationStdio,
  signal: AbortSignal,
): Promise<string> {
  if (command.argumentsJson.length > 100_000 || lifecycle.has(command.name))
    throw new Error("Invalid leased device operation.");
  const args = object.parse(JSON.parse(command.argumentsJson));
  validateRemoteDeviceCall(command.name, args, "executor");
  const selected = deviceSelection(args);

  if (
    (selected.deviceId && selected.deviceId !== device.id) ||
    (selected.platform &&
      selected.platform !== device.platform &&
      !(selected.platform === "apple" && device.platform === "ios"))
  )
    throw new Error("The operation selects a different device.");

  // The native discovery commands also inspect other devices, workspaces and the host toolchain.
  if (command.name === "doctor" || command.name === "capabilities")
    return deviceResult({ device, reserved: true, booted: device.booted });

  const mapped = resolveDeviceArtifactArgs(ctx, link, command, command.name, args);

  const params = bindAutomationCall(
    { name: command.name, arguments: { ...mapped, device: device.id, platform: device.platform } },
    { tool: AgentTool.DEVICE, session: agentToolSession(command.threadId) },
  );

  signal.throwIfAborted();
  let result;

  try {
    result = await stdio.call(params, signal);
  } catch {
    throw deviceUncertain();
  }

  if (!result) throw new Error("The installed Agent Device does not provide this tool.");
  signal.throwIfAborted();
  const json = JSON.stringify(result);

  if (Buffer.byteLength(json) > MAX_BYTES) throw new Error("The device response is too large.");

  return redactDeviceArtifactResult(ctx, link, command, json);
}
