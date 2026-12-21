import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentToolCallSchema,
  type AgentToolCall,
  type AgentToolResult,
  type DeviceSessionDefaults,
  type ThreadSpec,
} from "@canopy/contracts";
import { isJsonArray, isJsonObject, parseJson } from "@canopy/domain/json";
import {
  REMOTE_DEVICE_RESULT_CONTEXT_BYTES,
  remoteDeviceCallTimeoutMs,
  remoteDeviceToolSpecs,
  validateRemoteDeviceCall,
} from "@canopy/domain/remote-device-tools";
import { CallToolResultSchema, ToolSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { abortable, MAX_BYTES, requestDeadline } from "./protocol.ts";
import type { AutomationCall } from "./session-policy.ts";

export const MAX_ROUTED_DEVICE_RESULT_BYTES = MAX_BYTES + REMOTE_DEVICE_RESULT_CONTEXT_BYTES;

export interface RoutedAutomationMcp {
  tools: Tool[];
  call(params: AutomationCall, signal: AbortSignal): Promise<CallToolResult>;
}

function catalog(defaults: DeviceSessionDefaults | undefined): Tool[] {
  return remoteDeviceToolSpecs().map((spec) => {
    const tool = ToolSchema.parse(spec);

    if (tool.name === "acquire_device" || tool.name === "boot") {
      const properties = tool.inputSchema.properties;
      tool.inputSchema.properties = {
        ...properties,
        ...(defaults?.platform && { platform: { ...properties?.["platform"], default: defaults.platform } }),
        boot: { ...properties?.["boot"], default: defaults?.allowBoot ?? true },
        timeoutMs: { ...properties?.["timeoutMs"], default: (defaults?.acquireTimeoutSeconds ?? 60) * 1000 },
      };
    }

    return tool;
  });
}

const errorResult = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

function routedResult(result: AgentToolResult, label: string): CallToolResult {
  if (Buffer.byteLength(result.resultJson) > MAX_ROUTED_DEVICE_RESULT_BYTES)
    return errorResult(`${label} response too large`);

  const json = parseJson(result.resultJson);

  if (isJsonObject(json) && isJsonArray(json["content"])) {
    const parsed = CallToolResultSchema.safeParse(json);

    if (parsed.success) return result.isError ? { ...parsed.data, isError: true } : parsed.data;
  }

  if (result.isError && result.content && Buffer.byteLength(result.content) <= MAX_BYTES)
    return errorResult(result.content);

  return errorResult(`The gateway returned an invalid ${label === "Shared device" ? "device" : "desktop"} response`);
}

/** Only the gateway can authorize the requested action and choose its executor. */
export function routedDeviceMcp(
  callTool: (call: AgentToolCall, signal: AbortSignal) => Promise<AgentToolResult>,
  spec: ThreadSpec,
  currentTurn: () => string,
): RoutedAutomationMcp {
  return routedAutomation(callTool, spec, currentTurn, {
    tools: catalog(spec.agentToolDefaults?.device),
    route: "route_agent_device",
    label: "Shared device",
    timeout: remoteDeviceCallTimeoutMs,
    validate: validateRemoteDeviceCall,
  });
}

export function routedAutomation(
  callTool: (call: AgentToolCall, signal: AbortSignal) => Promise<AgentToolResult>,
  spec: ThreadSpec,
  currentTurn: () => string,
  config: {
    tools: Tool[];
    route: "route_agent_device" | "route_agent_desktop";
    label: string;
    timeout(name: string): number;
    validate(name: string, args: AutomationCall["arguments"]): void;
  },
): RoutedAutomationMcp {
  const { label } = config;

  return {
    tools: config.tools,
    async call(params, signal) {
      try {
        config.validate(params.name, params.arguments);
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : `Invalid ${label} call`);
      }

      const turnId = currentTurn();

      if (!turnId) return errorResult(`${label} tools require an active turn`);
      const argumentsJson = JSON.stringify({ name: params.name, arguments: params.arguments });

      if (Buffer.byteLength(argumentsJson) > 100_000)
        return errorResult(`${label} arguments exceed the 100,000-byte limit`);
      const timeout = config.timeout(params.name);
      const deadline = requestDeadline([signal], timeout);
      const callId = Bun.randomUUIDv7();

      try {
        deadline.signal.throwIfAborted();

        const result = await abortable(
          callTool(
            create(AgentToolCallSchema, {
              callId,
              itemId: callId,
              threadId: spec.threadId,
              turnId,
              toolName: config.route,
              argumentsJson,
              expiresAt: timestampFromDate(new Date(Date.now() + timeout)),
            }),
            deadline.signal,
          ),
          deadline.signal,
        );

        if (currentTurn() !== turnId) return errorResult(`The ${label} call's turn ended`);

        return routedResult(result, label);
      } catch {
        return errorResult(
          deadline.signal.aborted
            ? `${label} request interrupted. Its outcome may be unknown.`
            : `Lost the ${label} response. Its outcome may be unknown.`,
        );
      } finally {
        deadline.dispose();
      }
    },
  };
}
