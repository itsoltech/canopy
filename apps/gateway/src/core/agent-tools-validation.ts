import { AgentTool, type RunAgentTool, type AgentToolOutput, type AgentToolInfo, type ui } from "@canopy/contracts";
import { Schema } from "effect";
import { Code, ConnectError } from "@connectrpc/connect";

import {
  activeAgentToolVersion,
  agentToolPackages as TOOLS,
  agentToolUpdate,
  stableAgentToolVersion,
} from "@canopy/domain/release/agent-tools";
import { AGENT_TOOL_UPDATES_CAPABILITY } from "@canopy/domain/release/protocol";
import { isStaticPng } from "@canopy/domain/plugin-package";
import { remoteDesktopErrors } from "@canopy/domain/remote-desktop-errors";
import { desktopMcpCall } from "../desktop-command.ts";

export const AGENT_TOOLS = new Set(TOOLS.keys());

export const AGENT_WORKER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATIONS = new Set(["open", "snapshot", "screenshot", "click", "fill", "type", "press", "close"]);
const DEVICE_PLATFORMS = new Set(["ios", "android", "harmonyos", "vega", "macos", "linux", "web", "apple"]);

const Arguments = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.Number,
    name: Schema.String,
    arguments: Schema.String,
    elevationId: Schema.optionalKey(Schema.String),
  }),
);

const inputOf = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

export function parseAutomationArguments(argumentsJson: string) {
  const args = Schema.decodeUnknownSync(Arguments)(argumentsJson);
  const label = TOOLS.get(args.tool);

  if (!label || !/^[a-zA-Z0-9_-]{1,200}$/.test(args.name) || args.arguments.length > 80_000)
    throw new Error("Invalid automation arguments");
  const input = inputOf(args.arguments);

  return { args, label, input };
}

export function agentToolWorkerId(value: string): string {
  if (!AGENT_WORKER_ID.test(value)) throw new ConnectError("invalid worker id", Code.InvalidArgument);

  return value.toLowerCase();
}

export function validateAgentTool(tool: AgentTool): void {
  if (!AGENT_TOOLS.has(tool)) throw new ConnectError("unknown automation tool", Code.InvalidArgument);
}

export function desktopGrantChange(request: ui.SetAgentToolEnabledRequest) {
  const enabled = request.allowPhysicalInput ?? request.allowLockedUse;

  if (enabled === undefined) return;
  const kind = request.allowPhysicalInput !== undefined ? "physical" : "locked";

  if (
    request.tool !== AgentTool.DESKTOP ||
    request.deviceSharing ||
    request.expectedRevision !== undefined ||
    (kind === "physical" && request.allowLockedUse !== undefined)
  )
    throw new ConnectError(
      kind === "locked"
        ? "Choose only the locked use setting for Agent Desktop."
        : "Choose only the physical input setting for Agent Desktop.",
      Code.InvalidArgument,
    );

  return { kind, enabled } as const;
}

export function validateAgentToolInstall(request: ui.InstallAgentToolRequest) {
  validateAgentTool(request.tool);

  if (request.version && !stableAgentToolVersion(request.version))
    throw new ConnectError("invalid tool version", Code.InvalidArgument);

  if (request.installRuntime && request.tool !== AgentTool.BROWSER)
    throw new ConnectError("invalid automation install options", Code.InvalidArgument);
}

export function agentToolUpgradeOnly(
  version: string,
  tool: AgentToolInfo,
  latest: ui.CliLatest | undefined,
  capabilities: readonly string[],
) {
  if (!version || (!tool.managed && version === activeAgentToolVersion(tool))) return false;

  if (!capabilities.includes(AGENT_TOOL_UPDATES_CAPABILITY) || version !== agentToolUpdate(tool, latest))
    throw new ConnectError("Check for updates and select the tool again.", Code.FailedPrecondition);

  return true;
}

function validateArgument(label: string, value: string): void {
  if (value.length > 16_384) throw new ConnectError(`${label} is too long`, Code.InvalidArgument);

  for (const character of value) {
    const code = character.charCodeAt(0);
    const textWhitespace = label === "value" && (code === 9 || code === 10 || code === 13);

    if (!textWhitespace && (code < 32 || (code >= 127 && code <= 159)))
      throw new ConnectError(`${label} contains an invalid character`, Code.InvalidArgument);
  }
}

export function validateAgentToolOperation(operation: RunAgentTool): void {
  validateAgentTool(operation.tool);

  const native = operation.operation === "catalog" || operation.operation === "mcp";

  if (native || operation.desktopMcp) {
    if (
      !native ||
      !operation.desktopMcp ||
      operation.tool !== AgentTool.DESKTOP ||
      operation.desktopMcp.grantRevision ||
      operation.desktopMcp.allowPhysicalInput ||
      operation.desktopMcp.allowLockedUse
    )
      throw new ConnectError("Invalid Desktop call or permissions.", Code.InvalidArgument);
    desktopMcpCall(operation);
  } else if (!OPERATIONS.has(operation.operation))
    throw new ConnectError("unsupported automation operation", Code.InvalidArgument);

  for (const [label, value] of Object.entries({
    target: operation.target,
    value: operation.value,
    platform: operation.platform,
    session: operation.session,
    app: operation.app,
    windowId: operation.windowId,
    deviceId: operation.deviceId,
  }))
    validateArgument(label, value);

  if (operation.platform && (operation.tool !== AgentTool.DEVICE || !DEVICE_PLATFORMS.has(operation.platform)))
    throw new ConnectError("unsupported device platform", Code.InvalidArgument);

  for (const [label, value] of Object.entries({
    session: operation.session,
    app: operation.app,
    windowId: operation.windowId,
    deviceId: operation.deviceId,
  })) {
    if (value && (!value.trim() || value.startsWith("-")))
      throw new ConnectError(`${label} must be a non-option argument`, Code.InvalidArgument);
  }

  if (operation.tool === AgentTool.BROWSER && (operation.app || operation.windowId || operation.deviceId))
    throw new ConnectError("browser operations do not support app, window or device selectors", Code.InvalidArgument);

  if (operation.windowId && operation.tool !== AgentTool.DESKTOP)
    throw new ConnectError("only agent-desktop supports a window selector", Code.InvalidArgument);

  if (operation.deviceId && operation.tool !== AgentTool.DEVICE)
    throw new ConnectError("only agent-device supports a device selector", Code.InvalidArgument);

  if (operation.tool === AgentTool.DEVICE && operation.app && !["open", "close"].includes(operation.operation))
    throw new ConnectError("device app selectors require open or close", Code.InvalidArgument);

  if (operation.tool === AgentTool.DESKTOP) {
    if (operation.windowId && ["open", "close"].includes(operation.operation))
      throw new ConnectError("desktop open and close require an app without a window selector", Code.InvalidArgument);

    if ((operation.app || operation.windowId) && ["click", "fill", "type"].includes(operation.operation))
      throw new ConnectError(
        "desktop ref actions use the ref's window; omit app and window selectors",
        Code.InvalidArgument,
      );
  }

  if (operation.deviceId && !["ios", "macos", "apple", "android", "harmonyos", "vega"].includes(operation.platform))
    throw new ConnectError(
      "device IDs require an explicit Apple, Android, HarmonyOS or Vega platform",
      Code.InvalidArgument,
    );
}

const MAX_TEXT = 512 * 1024;
const MAX_IMAGE = 4 * 1024 * 1024;

export function validateAgentToolOutput(command: RunAgentTool, output: AgentToolOutput): void {
  const { operation, desktopMcp } = command;

  if (
    output.desktopError &&
    (command.tool !== AgentTool.DESKTOP ||
      !remoteDesktopErrors.has(output.desktopError) ||
      output.text ||
      output.mimeType ||
      output.data.length ||
      output.truncated)
  )
    throw new ConnectError("Invalid Desktop diagnostic.", Code.FailedPrecondition);

  if (output.operation !== operation || Buffer.byteLength(output.text) > MAX_TEXT || output.data.byteLength > MAX_IMAGE)
    throw new ConnectError("automation output is invalid or exceeds the size limit", Code.ResourceExhausted);

  const nativeImage = desktopMcp?.name === "desktop_screenshot";

  if (output.data.byteLength && ((operation !== "screenshot" && !nativeImage) || output.mimeType !== "image/png"))
    throw new ConnectError("invalid automation image output", Code.FailedPrecondition);

  if (desktopMcp && !output.desktopError) {
    if (nativeImage) {
      if (output.text || output.truncated || !isStaticPng(output.data.slice(), 8192))
        throw new ConnectError("Invalid Desktop screenshot.", Code.FailedPrecondition);
    } else if (output.mimeType || !output.text)
      throw new ConnectError("Missing or invalid Desktop response.", Code.FailedPrecondition);
  }
}
