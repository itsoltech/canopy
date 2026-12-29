import { createHash } from "node:crypto";
import type { JsonObject as MutableJsonObject } from "@bufbuild/protobuf";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { JsonObject } from "@canopy/domain";
import { Predicate, Schema } from "effect";
import type { McpConnection, ToolSpec } from "./types.ts";
import { httpMcpFailure, McpFailure, networkMcpFailure, protocolMcpFailure, type McpPhase } from "./mcp-errors.ts";
import { limitMcpResponse, limitMcpResult, mcpResultTooLarge } from "./mcp-result.ts";

export const MAX_REMOTE_MCP_TOOLS = 512;
export const MAX_REMOTE_MCP_PAGES = 64;
export const MAX_REMOTE_MCP_CATALOG_BYTES = 4 * 1024 * 1024;

export type McpResponseLimit =
  | (() => void)
  | { readonly maxBytes: number; readonly cumulative?: boolean; readonly onLimit: () => void };

/** The SDK has already parsed the wire JSON; this only states it in the gateway's JSON type. */
const toolSchema = Schema.decodeUnknownSync(Schema.JsonObject);
const resultSchema = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson));

/** Only the two remote transports are imported. No stdio or process launcher exists here. */
export async function withMcp<A>(
  server: McpConnection,
  signal: AbortSignal,
  use: (client: Client, classify: (cause: unknown) => McpFailure) => Promise<A>,
  requestPhase: McpPhase = "tools/call",
  responseLimit?: McpResponseLimit,
): Promise<A> {
  if (!server.enabled) throw new Error("MCP server is disabled");
  const url = new URL(server.url);
  const headers = new Headers(server.headers);
  let phase: McpPhase = "initialize";
  let failure: McpFailure | undefined;

  const responseCounter =
    responseLimit && !Predicate.isFunction(responseLimit) && responseLimit.cumulative ? { bytes: 0 } : undefined;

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

    if (!responseLimit) return response;

    return Predicate.isFunction(responseLimit)
      ? limitMcpResponse(response, responseLimit)
      : limitMcpResponse(response, responseLimit.onLimit, responseLimit.maxBytes, responseCounter);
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
  const catalogLimit = new AbortController();
  const active = AbortSignal.any([signal, catalogLimit.signal]);

  try {
    return await withMcp(server, active, (client) => listMcpTools(client, server, active), "tools/list", {
      maxBytes: MAX_REMOTE_MCP_CATALOG_BYTES,
      cumulative: true,
      onLimit: () => catalogLimit.abort(),
    });
  } catch (error) {
    if (catalogLimit.signal.aborted && !signal.aborted)
      throw new McpFailure(
        "protocol",
        error instanceof McpFailure ? error.phase : "tools/list",
        0,
        "catalog_too_large",
      );
    throw error;
  }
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
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  let catalogBytes = 0;

  do {
    pages += 1;

    if (pages > MAX_REMOTE_MCP_PAGES) throw new McpFailure("protocol", "tools/list", 0, "catalog_too_large");

    const page = await client.listTools(cursor ? { cursor } : {}, { signal, timeout: 15_000 });

    for (const t of page.tools) {
      if (tools.length >= MAX_REMOTE_MCP_TOOLS) throw new McpFailure("protocol", "tools/list", 0, "catalog_too_large");
      const description = `${server.name}: ${t.description ?? t.name}`.slice(0, 8000);
      const parameters = toolSchema(t.inputSchema);

      catalogBytes +=
        Buffer.byteLength(t.name) + Buffer.byteLength(description) + Buffer.byteLength(JSON.stringify(parameters));

      if (catalogBytes > MAX_REMOTE_MCP_CATALOG_BYTES)
        throw new McpFailure("protocol", "tools/list", 0, "catalog_too_large");

      tools.push({
        name: server.namespace
          ? namespacedMcpTool(server.namespace, t.name)
          : `mcp_${createHash("sha256").update(`${server.id}/${t.name}`).digest("hex").slice(0, 24)}`,
        description,
        parameters,
        source: "mcp",
        serverId: server.id,
        serverName: server.name,
        remoteName: t.name,
        readOnly: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true,
        dangerous: t.annotations?.destructiveHint === true,
      });
    }

    cursor = page.nextCursor;

    if (cursor) {
      if (seenCursors.has(cursor)) throw new McpFailure("protocol", "tools/list", 0, "invalid_pagination");
      seenCursors.add(cursor);
    }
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
