import { create } from "@bufbuild/protobuf";
import {
  AgentToolCallSchema,
  ItemStatus,
  type AgentToolCall,
  type AgentToolResult,
  type ConnectorTool,
  type InputAttachment,
  type ThreadEvent,
} from "@canopy/contracts";
import type { ThreadEventInit } from "../journal/index.ts";
import {
  type AgentBusToolName,
  type ToolJsonSpec,
  agentBusToolSpecs,
  agentBusToolsFor,
  PLATFORM_SERVER,
  viewImageSpec,
  VIEW_IMAGE_TOOL,
} from "@canopy/domain";
import { mediaSpecs } from "../media/index.ts";
import { commandStatus } from "@canopy/domain/items";
import { mediaToolResult, type McpMediaOptions, type McpAttachmentResult } from "./mcp-media.ts";
import type { McpToolsListed } from "../agent-tools-mcp/index.ts";
import type { McpServer } from "@canopy/acp";
import { advisorTool, ASK_ADVISOR } from "./advisor-tool.ts";
import { threadMemoryTools } from "./memory-tools.ts";
import { SSH_SHELL, sshShellLabel, sshShellTool } from "./ssh-shell-tool.ts";
import { THREAD_SHELL, threadShellTool } from "./thread-shell-tool.ts";
import { toolCallId } from "./tool-call-id.ts";
import { Schema } from "effect";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "./json.ts";
import { connectorImages } from "./mcp-connector-result.ts";
import { threadSecretOutputGuard } from "../runtime/thread-secrets.ts";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";

const McpRequest = Schema.Struct({
  id: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  method: Schema.String,
  params: Schema.optionalKey(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      arguments: Schema.optionalKey(Schema.Json),
      requestId: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
    }),
  ),
});

export interface PlatformMcp {
  server: Extract<McpServer, { type: "http" }>;
  close(): void;
}

export type { McpAttachmentContent, McpAttachmentResult } from "./mcp-media.ts";

/** Stateless Streamable HTTP MCP bound to loopback, authenticated and scoped to a single thread. */
export interface PlatformMcpOptions extends McpMediaOptions {
  threadId: string;
  depth: number;
  agentBus?: false | readonly AgentBusToolName[];
  restrictedTools?: readonly ToolJsonSpec[];
  enableMemory?: boolean;
  enableThreadShell?: boolean;
  enableSshShell?: boolean;
  enableAdvisor?: boolean;
  toolsListed?: McpToolsListed;
  toolMeta?: (name: string) => JsonObject | undefined;
  connectorTools?: readonly ConnectorTool[];
  record?(event: ThreadEventInit): Promise<ThreadEvent | void>;
  mediaAudio?: boolean;
  mediaTools?(): readonly ToolJsonSpec[];
  toolUseId?(tool: string, args: JsonValue): string | undefined;
  turnId(toolName: string): string;
  callTool(call: AgentToolCall, signal?: AbortSignal): Promise<AgentToolResult>;
  attachmentContent?(
    attachments: readonly InputAttachment[],
    signal: AbortSignal,
    call: AgentToolCall,
  ): Promise<McpAttachmentResult>;
}

function registeredMedia(options: PlatformMcpOptions) {
  return options.readMedia ? (options.mediaTools?.() ?? mediaSpecs(options.mediaAudio === true)) : [];
}

export function platformMcp(options: PlatformMcpOptions): PlatformMcp {
  const token = crypto.randomUUID();
  const pending = new Map<string | number, AbortController>();

  const tools = () =>
    options.restrictedTools ?? [
      ...(options.agentBus === false ? [] : agentBusToolSpecs(options.agentBus ?? agentBusToolsFor(options.depth))),
      ...threadMemoryTools(options.enableMemory),
      ...(options.enableThreadShell ? [threadShellTool] : []),
      ...(options.enableSshShell ? [sshShellTool] : []),
      ...(options.enableAdvisor ? [advisorTool] : []),
      ...(options.connectorTools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: decodeJsonObject(JSON.parse(t.inputSchemaJson)),
      })),
      ...(options.viewImage ? [viewImageSpec()] : []),
      ...registeredMedia(options),
    ];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });

      if (request.method !== "POST") return new Response(null, { status: 405 });
      let rpc: typeof McpRequest.Type;

      try {
        rpc = Schema.decodeUnknownSync(McpRequest)(await request.json());
      } catch {
        return new Response(null, { status: 400 });
      }

      if (rpc.id === undefined) {
        if (rpc.method === "notifications/cancelled" && rpc.params?.requestId !== undefined)
          pending.get(rpc.params.requestId)?.abort();

        return new Response(null, { status: 202 });
      }

      const reply = (
        result: JsonValue | { tools: readonly (ReturnType<typeof tools>[number] & { _meta?: JsonObject })[] },
      ) => Response.json({ jsonrpc: "2.0", id: rpc.id, result });

      if (rpc.method === "initialize")
        return reply({
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "Canopy", version: "1" },
        });

      if (rpc.method === "ping") return reply({});

      if (rpc.method === "tools/list") {
        const catalog = tools();
        options.toolsListed?.(PLATFORM_SERVER, catalog);

        return reply({
          tools: options.toolMeta
            ? catalog.map((item) => {
                const meta = options.toolMeta!(item.name);

                return meta ? { ...item, _meta: meta } : item;
              })
            : catalog,
        });
      }

      if (rpc.method !== "tools/call" || !tools().some((t) => t.name === rpc.params?.name))
        return Response.json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Unknown tool" } });

      if (!options.turnId(rpc.params!.name!))
        return reply({ content: [{ type: "text", text: "No active turn" }], isError: true });

      const abort = new AbortController();
      pending.set(rpc.id, abort);

      try {
        return await callTool(options, rpc, reply, AbortSignal.any([request.signal, abort.signal]));
      } finally {
        pending.delete(rpc.id);
      }
    },
    idleTimeout: 0,
  });

  return {
    server: {
      type: "http",
      name: PLATFORM_SERVER,
      url: `http://127.0.0.1:${server.port}/mcp`,
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    },
    close: () => {
      void server.stop(true);
    },
  };
}

/** A command can exit nonzero even though the shell ran it successfully. */
function shellItem(tool: string, input: JsonValue | undefined, status: ItemStatus, output: string) {
  const command = tool === SSH_SHELL ? sshShellLabel(input) : jsonString(jsonObject(input)?.["command"]);
  const exit = /^Exit code (-?\d+)\r?\n/.exec(output);
  const exitCode = exit ? Number(exit[1]) : undefined;

  return {
    status: commandStatus(status, exitCode),
    content: {
      case: "commandExecution" as const,
      value: { command, output, ...(exitCode !== undefined && { exitCode }) },
    },
  };
}

async function callTool(
  options: PlatformMcpOptions,
  rpc: typeof McpRequest.Type,
  reply: (result: JsonValue) => Response,
  signal: AbortSignal,
): Promise<Response> {
  const itemId = options.toolUseId?.(rpc.params!.name!, rpc.params?.arguments ?? {}) ?? crypto.randomUUID();
  const toolName = rpc.params!.name!;
  const turnId = options.turnId(toolName);
  const argumentsJson = JSON.stringify(rpc.params?.arguments ?? {});
  const connector = options.connectorTools?.find((t) => t.name === rpc.params!.name);

  const toolItem = (status: ItemStatus, output: string) => {
    if (!connector && (toolName === THREAD_SHELL || toolName === SSH_SHELL))
      return shellItem(toolName, rpc.params?.arguments, status, output);

    const isError = status === ItemStatus.FAILED;

    const content = connector
      ? {
          case: "toolCall" as const,
          value: {
            name: connector.remoteName,
            server: connector.accountName,
            inputJson: argumentsJson,
            output,
            isError,
            connectorAccountId: connector.accountId,
            connectorType: connector.connectorType,
            connectorAccountName: connector.accountName,
          },
        }
      : {
          case: "agentBusCall" as const,
          value: {
            toolName,
            argumentsJson: toolName === PLUGIN_PROPOSAL_TOOL ? "{}" : argumentsJson,
            resultJson: output,
            isError,
          },
        };

    return { status, content };
  };

  const record = (status: ItemStatus, output = "") => {
    if (!connector && toolName === ASK_ADVISOR) return;

    return options.record?.({
      turnId,
      body: {
        case: status === ItemStatus.IN_PROGRESS ? "itemStarted" : "itemCompleted",
        value: { item: { itemId, ...toolItem(status, output) } },
      },
    });
  };

  try {
    if (rpc.params?.name === VIEW_IMAGE_TOOL && options.viewImage) {
      const args = jsonObject(rpc.params.arguments);
      const path = jsonString(args?.["path"]);
      const image = await options.viewImage(path, args?.["original"] === true);
      const { redact } = threadSecretOutputGuard(options.threadId);

      const result = image.ok
        ? {
            content: [
              { type: "image", data: image.base64, mimeType: image.mimeType },
              { type: "text", text: redact(image.summary) },
            ],
          }
        : { content: [{ type: "text", text: redact(image.message) }], isError: true };

      await options.record?.({
        turnId,
        rawJson: JSON.stringify({ result }),
        body: {
          case: "itemCompleted",
          value: {
            item: {
              itemId,
              status: image.ok ? ItemStatus.COMPLETED : ItemStatus.FAILED,
              content: { case: "image", value: { path, source: VIEW_IMAGE_TOOL } },
            },
          },
        },
      });

      return reply(result);
    }

    if (!connector && options.readMedia && registeredMedia(options).some(({ name }) => name === toolName)) {
      const result = await mediaToolResult(
        options.readMedia,
        options.threadId,
        toolName,
        rpc.params?.arguments ?? {},
        options.mediaAudio === true,
      );

      await recordMedia(options, result, { turnId, itemId, toolName, argumentsJson });

      return reply({ content: result.content, isError: result.isError });
    }

    await record(ItemStatus.IN_PROGRESS);

    const call = create(AgentToolCallSchema, {
      callId: toolCallId(options.threadId, itemId),
      threadId: options.threadId,
      turnId,
      itemId,
      toolName,
      argumentsJson,
      connectorAccountId: connector?.accountId ?? "",
    });

    const result = await options.callTool(call, signal);

    const files =
      connector && !result.isError && result.attachments.length
        ? await options.attachmentContent?.(result.attachments, signal, call)
        : undefined;

    const isError = result.isError || (files?.isError ?? false);
    await record(isError ? ItemStatus.FAILED : ItemStatus.COMPLETED, result.content);

    const images = connector
      ? connectorImages(result.resultJson, threadSecretOutputGuard(options.threadId).redact)
      : [];

    // Codex selects structuredContent over the content blocks. The text summary already includes the metadata.
    return reply({
      content: [{ type: "text", text: result.content }, ...images, ...(files?.content ?? [])],
      isError,
    });
  } catch {
    await record(ItemStatus.FAILED, "Platform tool failed");

    return reply({ content: [{ type: "text", text: "Platform tool failed" }], isError: true });
  }
}

async function recordMedia(
  options: PlatformMcpOptions,
  result: McpAttachmentResult,
  {
    turnId,
    itemId,
    toolName,
    argumentsJson,
  }: { turnId: string; itemId: string; toolName: string; argumentsJson: string },
) {
  if (!options.record) return;
  const output = result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  const frames = result.content.filter((part) => part.type === "image").slice(0, 8);

  await options.record({
    turnId,
    ...(frames.length && { rawJson: JSON.stringify({ result: { content: frames } }) }),
    body: {
      case: "itemCompleted",
      value: {
        item: {
          itemId,
          status: result.isError ? ItemStatus.FAILED : ItemStatus.COMPLETED,
          content: {
            case: "toolCall",
            value: {
              server: PLATFORM_SERVER,
              name: toolName,
              inputJson: argumentsJson,
              output,
              isError: result.isError,
            },
          },
        },
      },
    },
  });
}
