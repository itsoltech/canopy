import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { DELEGATED_DEFAULT_LIMIT, DELEGATED_TASK_LIMIT } from "../core/thread-permission-default.ts";
import { FULL_ACCESS_REFUSED } from "../core/full-access.ts";
import { botTools } from "./tools-bots.ts";
import { ToolInputError } from "./tools-definition.ts";
import { interactionTools } from "./tools-interactions.ts";
import { projectTools } from "./tools-projects.ts";
import { scheduleTools } from "./tools-schedules.ts";
import { threadTools } from "./tools-threads.ts";
import { webhookTools } from "./tools-webhooks.ts";
import type { WebhookAccess } from "./webhooks/service.ts";

const catalog = [...projectTools, ...threadTools, ...interactionTools, ...botTools, ...scheduleTools, ...webhookTools];
const byName = new Map(catalog.map((tool) => [tool.definition.name, tool]));

const maxResultBytes = 512 * 1_024;

export function isExternalMcpMethod(name: string): boolean {
  return catalog.some((tool) => tool.method?.methodKind === "unary" && tool.method.localName === name);
}

export function isExternalMcpStreamMethod(name: string): boolean {
  return catalog.some((tool) => tool.method?.methodKind === "server_streaming" && tool.method.localName === name);
}

const toolError = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

function publicToolError(cause: unknown) {
  if (cause instanceof ToolInputError) return toolError(cause.message);

  // RPC messages, details and metadata may contain diagnostics from a worker or peer.
  const { code, rawMessage } = ConnectError.from(cause);

  if (
    code === Code.InvalidArgument &&
    [DELEGATED_DEFAULT_LIMIT, DELEGATED_TASK_LIMIT, FULL_ACCESS_REFUSED].includes(rawMessage)
  )
    return toolError(rawMessage);

  switch (code) {
    case Code.InvalidArgument:
      return toolError("Canopy rejected the arguments. Check the IDs, placement and options for this tool.");
    case Code.NotFound:
      return toolError("Canopy could not find the requested resource.");
    case Code.PermissionDenied:
    case Code.Unauthenticated:
      return toolError("This connection is no longer authorized for this Canopy operation.");
    case Code.FailedPrecondition:
    case Code.Aborted:
    case Code.AlreadyExists:
      return toolError(
        "Canopy could not apply the request in its current state. Refresh the resource before retrying.",
      );
    case Code.Unavailable:
      return toolError(
        "The Canopy operation is currently unavailable. Check whether the worker or linked computer is online.",
      );
    case Code.ResourceExhausted:
      return toolError("The Canopy operation reached a size or capacity limit. Narrow the request and retry.");
    case Code.Canceled:
      return toolError("The Canopy operation was cancelled.");
    case Code.DeadlineExceeded:
      return toolError("The Canopy operation did not finish in time.");
    case Code.Unimplemented:
      return toolError("This operation is unavailable on the target Canopy gateway.");
    default:
      return toolError("The Canopy operation failed.");
  }
}

/** Attach owner operations to a server using a transport already scoped to its authenticated grant. */
export function attachCanopyTools(
  server: Server,
  transport: Transport,
  signal: AbortSignal,
  webhooks: WebhookAccess,
): void {
  server.registerCapabilities({ tools: {} });
  server.setRequestHandler(ListToolsRequestSchema, () => {
    signal.throwIfAborted();

    return { tools: catalog.map((tool) => tool.definition) };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, context) => {
    const tool = byName.get(params.name);

    if (!tool) return toolError("This Canopy tool is unavailable. Use tools/list to see the available operations.");

    const callSignal = AbortSignal.any([signal, context.signal]);

    try {
      const result = await tool.run(params.arguments ?? {}, transport, callSignal, webhooks);
      callSignal.throwIfAborted();
      const text = JSON.stringify(result);

      if (Buffer.byteLength(text) > maxResultBytes)
        return toolError("This result is too large. Narrow the filters or request a smaller page.");

      return { structuredContent: result, content: [{ type: "text", text }] };
    } catch (cause) {
      return callSignal.aborted ? toolError("The Canopy operation was cancelled.") : publicToolError(cause);
    }
  });
}
