import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  RemoteDesktopCallSchema,
  RunAgentToolSchema,
  type RemoteDesktopCall,
  type RunAgentTool,
} from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import { isJsonObject, parseJson, str, type JsonObject } from "@canopy/domain/json";
import {
  desktopFields,
  desktopOperations,
  REMOTE_DESKTOP_ARGUMENT_LIMIT,
  validateRemoteDesktopCall,
} from "@canopy/domain/remote-desktop-tools";
import { Schema } from "effect";
import { Invalid } from "./store/errors.ts";

const optionalString = Schema.optionalKey(Schema.String);

const valid = Schema.is(
  Schema.Struct({
    worker_id: Schema.String,
    operation: Schema.String,
    app: optionalString,
    window_id: optionalString,
    target: optionalString,
    value: optionalString,
    name: optionalString,
  }),
);

function checkedCall(name: string, input: JsonObject): RemoteDesktopCall {
  if (!validateRemoteDesktopCall(name, input))
    throw new Invalid(
      "Unsupported Desktop tool or arguments. Use catalog to check the available tools and their inputs.",
    );

  return create(RemoteDesktopCallSchema, { name, argumentsJson: JSON.stringify(input) });
}

// Keep text, search terms and window titles out of the approval request.
function selectors(input: JsonObject) {
  return {
    app: str(input["app"]),
    windowId: str(input["window_id"]),
    target: str(input["ref_id"] ?? input["root"] ?? input["element"] ?? input["from"] ?? input["to"]),
  };
}

function nativeCommand(operation: string, name: string | undefined, args: JsonObject) {
  if (["app", "window_id", "target", "value"].some((key) => Object.hasOwn(args, key)))
    throw new Invalid("Omit top-level app, window_id, target and value for mcp and catalog.");

  if (operation === "catalog") {
    if (Object.hasOwn(args, "arguments"))
      throw new Invalid("For catalog, supply only worker_id, operation and optional name.");

    return { desktopMcp: checkedCall("desktop_tools", name === undefined ? {} : { name }) };
  }

  const input = args["arguments"];

  if (!name || name === "desktop_tools" || !isJsonObject(input))
    throw new Invalid("For mcp, supply a tool name from catalog and its arguments object. Use {} for no arguments.");

  return { desktopMcp: checkedCall(name, input), ...selectors(input) };
}

export function desktopCommand(session: string, args: JsonObject, catalog: "list_workers" | "list_desktops") {
  if (
    !valid(args) ||
    Object.keys(args).some((key) => !Object.hasOwn(desktopFields, key)) ||
    !desktopOperations.includes(args.operation)
  )
    throw new Invalid(
      "Choose a supported desktop operation. Use only worker_id, operation, app, window_id, target, value, name and arguments.",
    );
  const { worker_id: worker, operation, name, app = "", window_id: windowId = "", target = "", value = "" } = args;

  if (!isEntityId(worker)) throw new Invalid(`Copy the computer’s id from ${catalog}.`);
  const base = { tool: AgentTool.DESKTOP, session, operation };

  if (operation === "catalog" || operation === "mcp") {
    const native = nativeCommand(operation, name, args);

    return { worker, operation: create(RunAgentToolSchema, { ...base, ...native }) };
  }

  if (name !== undefined || Object.hasOwn(args, "arguments"))
    throw new Invalid("Use name only for mcp or catalog and arguments only for mcp.");

  if (["press", "type", "fill"].includes(operation) !== (args.value !== undefined))
    throw new Invalid("Specify value only for press, type or fill.");

  const command = create(RunAgentToolSchema, { ...base, app, windowId, target, value });
  // Apply the same restrictions before consent even if the destination only supports legacy calls.
  legacyCall(command);

  return { worker, operation: command };
}

function legacyCall({ operation, app, windowId, target, value }: RunAgentTool): RemoteDesktopCall {
  const ref = ["click", "type", "fill"].includes(operation);

  if (ref && (app || windowId || !/^@[^\s:]+:e\d+$/.test(target)))
    throw new Invalid("Copy the qualified target ref from a snapshot. Omit app and window_id.");

  if (
    !ref &&
    (!app.trim() ||
      app.startsWith("-") ||
      target ||
      windowId.startsWith("-") ||
      (windowId && ["open", "close"].includes(operation)))
  )
    throw new Invalid("Specify the app. Use window_id only for snapshot, screenshot or press.");

  if (value && !["press", "type", "fill"].includes(operation))
    throw new Invalid("Specify value only for press, type or fill.");

  const scope = { app, ...(windowId && { window_id: windowId }) };

  switch (operation) {
    case "snapshot":
      return checkedCall("desktop_snapshot", { ...scope, interactive_only: true });
    case "screenshot":
      return checkedCall("desktop_screenshot", scope);
    case "press":
      return checkedCall("desktop_press", { ...scope, combo: value });
    case "open":
      return checkedCall("desktop_launch", { app });
    case "close":
      return checkedCall("desktop_close_app", { app });
    case "click":
      return checkedCall("desktop_click", { ref_id: target });
    case "type":
      return checkedCall("desktop_type", { ref_id: target, text: value });
    case "fill":
      return checkedCall("desktop_set_value", { ref_id: target, value });
    default:
      throw new Invalid("Choose a supported desktop operation.");
  }
}

// Linux can send even targeted keys via XTEST and resolve bare app names through PATH.
// Neither the physical input grant nor launch validation is guaranteed on a legacy hop.
export function requiresDesktopMcp(operation: RunAgentTool, os?: string) {
  return (
    Boolean(operation.desktopMcp) ||
    ((operation.operation === "press" || operation.operation === "open") && os !== "darwin" && os !== "win32")
  );
}

/** Rebuild the call at the destination. Only that gateway can add grants after validation. */
export function desktopMcpCall(operation: RunAgentTool): RemoteDesktopCall {
  const { tool, desktopMcp, app, windowId, target, value } = operation;

  if (tool !== AgentTool.DESKTOP || operation.platform || operation.deviceId || operation.showBrowserWindow)
    throw new Invalid("Choose a Desktop operation.");

  if (operation.operation !== "catalog" && operation.operation !== "mcp") {
    if (desktopMcp) throw new Invalid("Unexpected Desktop arguments.");

    return legacyCall(operation);
  }

  if (
    !desktopMcp ||
    desktopMcp.allowPhysicalInput ||
    desktopMcp.allowLockedUse ||
    desktopMcp.grantRevision ||
    value ||
    (operation.operation === "catalog") !== (desktopMcp.name === "desktop_tools") ||
    desktopMcp.argumentsJson.length > REMOTE_DESKTOP_ARGUMENT_LIMIT
  )
    throw new Invalid("Invalid Desktop call or permissions.");

  const input = parseJson(desktopMcp.argumentsJson);

  if (!isJsonObject(input)) throw new Invalid("Supply Desktop arguments as an object.");
  const expected = selectors(input);

  if (app !== expected.app || windowId !== expected.windowId || target !== expected.target)
    throw new Invalid("Desktop selectors do not match the requested action.");

  return checkedCall(desktopMcp.name, input);
}
