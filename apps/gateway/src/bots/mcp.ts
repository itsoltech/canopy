import { createHash } from "node:crypto";
import type { JsonObject as MutableJsonObject } from "@bufbuild/protobuf";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import type { McpConnection, ToolSpec } from "./types.ts";
import { httpMcpFailure, McpFailure, networkMcpFailure, protocolMcpFailure, type McpPhase } from "./mcp-errors.ts";
import { limitMcpResponse, limitMcpResult, mcpResultTooLarge } from "./mcp-result.ts";

/** The SDK has already parsed the wire JSON; this only states it in the gateway's JSON type. */
const toolSchema = Schema.decodeUnknownSync(Schema.JsonObject);
const resultSchema = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson));

/** Only the two remote transports are imported. No stdio or process launcher exists here. */
export async function withMcp<A>(
  server: McpConnection,
  signal: AbortSignal,
  use: (client: Client, classify: (cause: unknown) => McpFailure) => Promise<A>,
  requestPhase: McpPhase = "tools/call",
  onResponseLimit?: () => void,
): Promise<A> {
  if (!server.enabled) throw new Error("MCP server is disabled");
  const url = new URL(server.url);
  const headers = new Headers(server.headers);
  let phase: McpPhase = "initialize";
  let failure: McpFailure | undefined;

  const safeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const target = new URL(input instanceof Request ? input.url : String(input));

    if (target.origin !== url.origin) throw new Error("MCP endpoint changed origin");

    let response: Response;

    try {
      response = await fetch(input, {
        ...init,
        headers: new Headers({ ...Object.fromEntries(new Headers(init?.headers)), ...Object.fromEntries(headers) }),
        redirect: "error",
        signal,
      });
    } catch (cause) {
      failure = networkMcpFailure(cause, phase, signal);
      throw failure;
    }

    // A Streamable HTTP server may decline the optional GET stream or session DELETE.
    if (!response.ok && (init?.method === "POST" || server.transport === "sse")) {
      failure = await httpMcpFailure(response, phase);
      throw failure;
    }

    return onResponseLimit ? limitMcpResponse(response, onResponseLimit) : response;
  };

  const transport =
    server.transport === "sse"
      ? new SSEClientTransport(url, {
          fetch: safeFetch,
          requestInit: { headers, redirect: "error" },
          eventSourceInit: { fetch: safeFetch },
        })
      : new StreamableHTTPClientTransport(url, {
          fetch: safeFetch,
          requestInit: { headers, redirect: "error" },
          reconnectionOptions: {
            maxRetries: 0,
            maxReconnectionDelay: 1000,
            initialReconnectionDelay: 1000,
            reconnectionDelayGrowFactor: 1,
          },
        });

  const client = new Client({ name: "Canopy", version: "1" }, { capabilities: {} });

  const abort = () => {
    // Abort and finalization can both close this client.
    void client.close().catch(() => undefined);
  };

  signal.addEventListener("abort", abort, { once: true });

  try {
    signal.throwIfAborted();
    await client.connect(transport);
    phase = requestPhase;

    return await use(client, (cause) => {
      const error = protocolMcpFailure(failure ?? cause, phase, signal);
      failure = undefined;

      return error;
    });
  } catch (cause) {
    throw protocolMcpFailure(failure ?? cause, phase, signal);
  } finally {
    signal.removeEventListener("abort", abort);
    // Abort and finalization can both close this client.
    await client.close().catch(() => undefined);
  }
}

export async function mcpTools(server: McpConnection, signal: AbortSignal): Promise<ToolSpec[]> {
  return withMcp(server, signal, (client) => listMcpTools(client, server, signal), "tools/list");
}

export function namespacedMcpTool(namespace: string, name: string) {
  const remote = name.replace(/[^a-zA-Z0-9_]/g, "_");

  const suffix =
    remote.length > 22 || remote !== name
      ? `${remote.slice(0, 13)}_${createHash("sha256").update(name).digest("hex").slice(0, 8)}`
      : remote;

  return `${namespace.slice(0, 39)}__${suffix}`;
}

export async function listMcpTools(client: Client, server: McpConnection, signal: AbortSignal): Promise<ToolSpec[]> {
  const tools: ToolSpec[] = [];
  let cursor: string | undefined;

  do {
    const page = await client.listTools(cursor ? { cursor } : {}, { signal, timeout: 15_000 });

    for (const t of page.tools) {
      tools.push({
        name: server.namespace
          ? namespacedMcpTool(server.namespace, t.name)
          : `mcp_${createHash("sha256").update(`${server.id}/${t.name}`).digest("hex").slice(0, 24)}`,
        description: `${server.name}: ${t.description ?? t.name}`.slice(0, 8000),
        parameters: toolSchema(t.inputSchema),
        source: "mcp",
        serverId: server.id,
        serverName: server.name,
        remoteName: t.name,
        readOnly: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true,
        dangerous: t.annotations?.destructiveHint === true,
      });
    }

    cursor = page.nextCursor;

    if (tools.length > 256) throw new Error("MCP tool catalog is too large");
  } while (cursor);

  return tools;
}

export async function mcpCall(
  server: McpConnection,
  tool: ToolSpec,
  args: JsonObject,
  signal: AbortSignal,
  redact: (json: string) => string,
): Promise<MutableJsonObject> {
  const responseLimit = new AbortController();
  const active = AbortSignal.any([signal, responseLimit.signal]);

  return withMcp(
    server,
    active,
    async (client) => {
      const result = await client.callTool({ name: tool.remoteName!, arguments: args }, undefined, {
        signal: active,
        timeout: 120_000,
      });

      const limited = limitMcpResult(resultSchema(result));
      const json = JSON.stringify(limited);
      const safe = redact(json);

      return safe === json ? limited : limitMcpResult(resultSchema(JSON.parse(safe)));
    },
    "tools/call",
    () => responseLimit.abort(),
  ).catch((error) => {
    if (responseLimit.signal.aborted && !signal.aborted) return mcpResultTooLarge;
    throw error;
  });
}
