import { AgentTool, type RunAgentTool } from "@canopy/contracts";
import { Schema } from "effect";
import { Code, ConnectError } from "@connectrpc/connect";

export const AGENT_TOOLS = new Set([AgentTool.BROWSER, AgentTool.DESKTOP, AgentTool.DEVICE]);

export const AGENT_TOOL_VERSIONS = new Map([
  [AgentTool.BROWSER, "0.43.0"],
  [AgentTool.DESKTOP, "1.3.1"],
  [AgentTool.DEVICE, "0.21.37"],
]);

export const AGENT_WORKER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATIONS = new Set(["open", "snapshot", "screenshot", "click", "fill", "type", "press", "close"]);
const DEVICE_PLATFORMS = new Set(["ios", "android", "harmonyos", "vega", "macos", "linux", "web", "apple"]);

const TOOLS = new Map([
  [AgentTool.BROWSER, "agent-browser"],
  [AgentTool.DESKTOP, "agent-desktop"],
  [AgentTool.DEVICE, "agent-device"],
]);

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

  if (!OPERATIONS.has(operation.operation))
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
