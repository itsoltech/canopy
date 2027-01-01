import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, type RunAgentTool } from "@canopy/contracts";
import { isJsonObject, parseJson, str } from "@canopy/domain/json";
import { desktopError, type DesktopError } from "@canopy/domain/remote-desktop-errors";
import {
  REMOTE_DESKTOP_ARGUMENT_LIMIT,
  remoteDesktopArgumentNames,
  remoteDesktopArgumentSchema,
  remoteDesktopNames,
  validateRemoteDesktopCall,
} from "@canopy/domain/remote-desktop-tools";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { JsonSchemaValidator } from "@modelcontextprotocol/sdk/validation";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { z } from "zod";
import { BACKGROUND, desktopBackgroundRead } from "../agent-tools-mcp/desktop-background.ts";
import { bindAutomationCall } from "../agent-tools-mcp/policy.ts";
import { ToolCall } from "../agent-tools-mcp/protocol.ts";
import type { AutomationCall, AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import type { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import type { DesktopReadGrant } from "./desktop-background.ts";
import { desktopSessionState } from "./desktop-session.ts";
import { remoteDesktopLaunch } from "./remote-desktop-launch.ts";
import { remoteDesktopResult } from "./remote-desktop-result.ts";
import { MAX_AGENT_TOOL_TEXT_BYTES } from "./text.ts";

const sessionId = /^(?:bot|remote)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const revision = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const physical = new Set([
  "desktop_focus_window",
  "desktop_open_system_surface",
  "desktop_minimize",
  "desktop_maximize",
  "desktop_restore",
  "desktop_move_window",
  "desktop_resize_window",
  "desktop_hover",
  "desktop_drag",
]);

export function desktopFailure(operation: string, message: DesktopError) {
  return create(AgentToolOutputSchema, { operation, desktopError: message });
}

/** A legacy gateway can forward unknown proto fields. Require the new operation and an otherwise empty wire shape. */
export function validDesktopScope(command: RunAgentTool) {
  return (
    command.tool === AgentTool.DESKTOP &&
    sessionId.test(command.session) &&
    !command.app &&
    !command.windowId &&
    !command.value &&
    !command.deviceId &&
    !command.platform &&
    !command.showBrowserWindow
  );
}

export function remoteDesktopCall(command: RunAgentTool) {
  const { desktopMcp: mcp, operation } = command;

  if (!mcp || command.target || Buffer.byteLength(mcp.argumentsJson) > REMOTE_DESKTOP_ARGUMENT_LIMIT) return;

  if (mcp.grantRevision !== "initial" && !revision.test(mcp.grantRevision)) return;
  const input = parseJson(mcp.argumentsJson);

  if (!isJsonObject(input) || !validateRemoteDesktopCall(mcp.name, input)) return;

  if (operation === "catalog") {
    if (mcp.name !== "desktop_tools") return;

    return { operation, name: str(input["name"]), mcp } as const;
  }

  if (operation !== "mcp" || !remoteDesktopNames.has(mcp.name)) return;

  const call = bindAutomationCall(ToolCall.parse({ name: mcp.name, arguments: input }), {
    tool: AgentTool.DESKTOP,
    session: command.session,
  });

  return { operation, name: mcp.name, mcp, call } as const;
}

type Request = NonNullable<ReturnType<typeof remoteDesktopCall>>;

const enumProperty = z.object({ enum: z.array(z.string()).optional() });

/** Only expose the intersection of the target's actual schema and the remote API. */
function restricted(tool: Tool) {
  const allowed = remoteDesktopArgumentNames(tool.name);
  const policy = remoteDesktopArgumentSchema(tool.name);
  const required = [...new Set([...(tool.inputSchema.required ?? []), ...policy.required])];

  const properties = Object.fromEntries(
    Object.entries(tool.inputSchema.properties ?? {}).filter(([key]) => allowed.has(key)),
  );

  for (const [key, choices] of policy.enums) {
    if (!Object.hasOwn(properties, key)) continue;
    const parsed = enumProperty.safeParse(properties[key]);

    if (!parsed.success) return;
    const native = parsed.data.enum;
    const values = native ? choices.filter((value) => native.includes(value)) : choices;

    if (!values.length) delete properties[key];
    else properties[key] = { type: "string", enum: values };
  }

  if (required.some((key) => !Object.hasOwn(properties, key))) return;

  const inputSchema = { type: "object", properties, additionalProperties: false, required } as const;
  let validate: JsonSchemaValidator<AutomationCall["arguments"]> | undefined;

  return {
    descriptor: { name: tool.name, inputSchema },
    accepts(input: AutomationCall["arguments"]) {
      validate ??= new AjvJsonSchemaValidator().getValidator(inputSchema);

      return validate(input).valid;
    },
  };
}

async function desktopCatalog(stdio: AutomationStdio, signal: AbortSignal) {
  const { tools } = await stdio.list(signal);

  return tools.flatMap((tool) => {
    if (!remoteDesktopNames.has(tool.name)) return [];

    if ((tool.name === BACKGROUND || tool.name === desktopSessionState.name) && !stdio.backgroundRequest) return [];
    const safe = restricted(tool);

    return safe ? [safe] : [];
  });
}

function foreground(call: AutomationCall, platform: NodeJS.Platform) {
  return (
    physical.has(call.name) ||
    call.name.startsWith("desktop_mouse_") ||
    // The Linux driver uses XTEST even for a focused window in headless mode.
    (call.name === "desktop_press" &&
      (platform === "linux" || (!call.arguments["app"] && !call.arguments["window_id"]))) ||
    (call.name === "desktop_launch" && call.arguments["activate"] === true)
  );
}

async function invoke(
  stdio: AutomationStdio,
  request: Extract<Request, { operation: "mcp" }>,
  signal: AbortSignal,
  live: () => boolean,
) {
  const { call, mcp } = request;

  const context: AutomationContext = { desktopLive: live };
  // The legacy snapshot alias asks for interactive controls only. Keep that restriction in the native read.
  const interactiveOnly = call.name === "desktop_snapshot" && call.arguments["interactive_only"] === true;
  const { interactive_only: _filter, ...selectors } = call.arguments;
  const read = interactiveOnly ? { name: call.name, arguments: selectors } : call;
  const background = call.name === BACKGROUND ? call : desktopBackgroundRead(read);
  let effective = call;

  if (background && stdio.backgroundRequest) {
    const binding = stdio.backgroundRequest(background);

    if ("refusal" in binding) {
      if (call.name === BACKGROUND)
        return desktopFailure("mcp", call.arguments["ref_id"] ? desktopError.stale : desktopError.offConsole);
    } else if (call.name === BACKGROUND || binding.input.locked) {
      const { locked, controlRole, ref_id } = binding.input;

      if (locked && !mcp.allowLockedUse) return desktopFailure("mcp", desktopError.locked);

      if (ref_id && !controlRole) return desktopFailure("mcp", desktopError.unsupportedControl);
      const grant: DesktopReadGrant = { locked, controlRole, live, interactiveOnly };
      context.background = grant;
      effective = background;
    }
  }

  if (!live()) return desktopFailure("mcp", desktopError.denied);
  const result = await stdio.call(effective, signal, context);

  return remoteDesktopResult(effective, result);
}

export interface DesktopRuntime {
  readonly stdio: AutomationStdio;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  catalog?: Awaited<ReturnType<typeof desktopCatalog>>;
}

export async function executeRemoteDesktop(
  runtime: DesktopRuntime,
  request: Request,
  signal: AbortSignal,
  live: () => boolean,
) {
  const { stdio, env, platform } = runtime;
  const tools = (runtime.catalog ??= await desktopCatalog(stdio, signal));
  const { name, operation } = request;
  const tool = tools.find((item) => item.descriptor.name === name);

  if (name && !tool) return desktopFailure(operation, desktopError.unsupported);

  if (request.operation === "catalog") {
    const text = JSON.stringify(
      tool?.descriptor ?? {
        tools: tools.map((item) => item.descriptor.name),
        allow_physical_input: request.mcp.allowPhysicalInput,
        allow_locked_use: request.mcp.allowLockedUse,
      },
    );

    if (Buffer.byteLength(text) > MAX_AGENT_TOOL_TEXT_BYTES) return desktopFailure(operation, desktopError.malformed);

    return create(AgentToolOutputSchema, { operation, text });
  }

  if (!tool?.accepts(request.call.arguments)) return desktopFailure(operation, desktopError.arguments);

  if (!request.mcp.allowPhysicalInput && foreground(request.call, platform))
    return desktopFailure(operation, desktopError.foreground);

  if (name === "desktop_launch") {
    // The exported app name can also resolve to a PATH binary. Recheck after a cold start, right at dispatch.
    const app = str(request.call.arguments["app"]);
    let blocked = false;

    const result = await invoke(stdio, request, signal, () => {
      if (!live() || blocked) return false;
      blocked = !remoteDesktopLaunch(app, env, platform);

      return !blocked;
    });

    return blocked ? desktopFailure(operation, desktopError.launch) : result;
  }

  return invoke(stdio, request, signal, live);
}
