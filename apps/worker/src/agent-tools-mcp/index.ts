import { AgentTool } from "@canopy/contracts";
import { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { REMOTE_DEVICE_TRANSFER_MS } from "@canopy/domain/remote-device-tools";
import { AutomationStdio, type LocalAutomationServer } from "./stdio.ts";
import { elevatedTools, type ElevatedInput } from "./elevated-input.ts";
import { bindAutomationCall } from "./policy.ts";
import { BACKGROUND, LOCKED_USE_OFF, desktopBackgroundRead } from "./desktop-background.ts";
import { MAX_ROUTED_DEVICE_RESULT_BYTES, type RoutedAutomationMcp } from "./remote-device.ts";
import type { AutomationCall, AutomationContext, AutomationScope } from "./session-policy.ts";
import {
  abortable,
  Cancellation,
  failure,
  MAX_BYTES,
  MAX_PENDING,
  readRequest,
  requestDeadline,
  reply,
  ToolCall,
  type Rpc,
  type RpcId,
} from "./protocol.ts";

export type { LocalAutomationServer } from "./stdio.ts";

export type McpToolsListed = (server: string, tools: readonly { name: string }[]) => void;

export interface LocalAutomationMcpOptions {
  servers: readonly LocalAutomationServer[];
  routedDesktop?: RoutedAutomationMcp;
  routedDevice?: RoutedAutomationMcp;
  elevatedInput?: ElevatedInput | undefined;
  env: Record<string, string>;
  toolsListed?: McpToolsListed;
  /**
   * Reject unless this tool is enabled and the thread has a current, permitted active turn. `authorization`
   * identifies this admission; the call's context can refer to it.
   */
  authorize(
    name: string,
    toolName: string,
    argsJson: string,
    signal: AbortSignal,
    authorization: string,
  ): Promise<void | (() => void)>;
  /** What one admitted call may ask of its turn, bound to that call's authorization. */
  context?: (authorization: string) => AutomationContext;
}

export interface LocalAutomationMcp {
  servers: { name: string; url: string; headers: Record<string, string>; timeoutMs?: number }[];
  releaseIdle(): void;
  close(): Promise<void>;
}

interface Endpoint {
  name: string;
  token: string;
  backend: { stdio: AutomationStdio; scope: AutomationScope | undefined } | { routed: RoutedAutomationMcp };
  pending: Map<RpcId, AbortController>;
}

/** Authenticated, stateless Streamable HTTP; commands and environment come only from the worker. */
export function createLocalAutomationMcp(options: LocalAutomationMcpOptions): LocalAutomationMcp {
  const endpoints = new Map<string, Endpoint>();

  const register = (name: string, backend: Endpoint["backend"]) => {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(name) || endpoints.has(`/mcp/${name}`))
      throw new Error("Invalid or duplicate local automation server name");
    endpoints.set(`/mcp/${name}`, { name, backend, token: crypto.randomUUID(), pending: new Map() });
  };

  for (const descriptor of options.servers)
    register(descriptor.name, { scope: descriptor.scope, stdio: new AutomationStdio(descriptor, options.env) });

  if (options.routedDesktop) register("agent_remote_desktop", { routed: options.routedDesktop });

  if (options.routedDevice) register("agent_device", { routed: options.routedDevice });

  const stopped = new AbortController();
  let active = 0;
  let closing: Promise<void> | undefined;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: MAX_BYTES,
    idleTimeout: 0,
    async fetch(request) {
      const endpoint = endpoints.get(new URL(request.url).pathname);

      if (!endpoint || request.headers.get("authorization") !== `Bearer ${endpoint.token}`)
        return new Response(null, { status: 401 });

      if (stopped.signal.aborted) return new Response(null, { status: 503 });

      if (request.method !== "POST") return new Response(null, { status: 405 });

      if (active >= MAX_PENDING * 2) return new Response(null, { status: 429 });
      active++;
      const deadline = requestDeadline([request.signal, stopped.signal]);

      try {
        const rpc = await readRequest(request, deadline.signal);

        if ("routed" in endpoint.backend) {
          // Once the body is read the routed tool supplies its own deadline, including artifact transfer.
          deadline.dispose();

          return await handle(endpoint, options, rpc, AbortSignal.any([request.signal, stopped.signal]));
        }

        return await handle(endpoint, options, rpc, deadline.signal);
      } catch {
        return new Response(null, { status: deadline.signal.aborted ? 408 : 400 });
      } finally {
        deadline.dispose();
        active--;
      }
    },
  });

  return {
    servers: [...endpoints].map(([path, endpoint]) => ({
      name: endpoint.name,
      url: `http://127.0.0.1:${server.port}${path}`,
      headers: { Authorization: `Bearer ${endpoint.token}` },
      ...("routed" in endpoint.backend && {
        timeoutMs: endpoint.name === "agent_remote_desktop" ? 305_000 : REMOTE_DEVICE_TRANSFER_MS,
      }),
      ...(endpoint.name === "agent_desktop" && options.elevatedInput && { timeoutMs: 305_000 }),
    })),
    releaseIdle() {
      for (const { backend } of endpoints.values()) {
        if ("stdio" in backend) backend.stdio.releaseIdle();
      }
    },
    close() {
      stopped.abort();
      options.elevatedInput?.close();
      closing ??= Promise.all([
        server.stop(true),
        ...[...endpoints.values()].flatMap(({ backend }) => ("stdio" in backend ? [backend.stdio.close()] : [])),
      ]).then(() => {});

      return closing;
    },
  };
}

function authorizationInput(name: string, stdio: AutomationStdio, call: AutomationCall) {
  if (call.name !== BACKGROUND) return { input: call.arguments };

  if (name !== "agent_desktop" || !stdio.backgroundRequest) throw new Error("Background Desktop is unavailable");

  return stdio.backgroundRequest(call);
}

function lockedDesktopRoute(
  name: string,
  scope: AutomationScope | undefined,
  stdio: AutomationStdio,
  call: AutomationCall,
) {
  if (name !== "agent_desktop" || scope?.tool !== AgentTool.DESKTOP || !scope.session || !stdio.backgroundRequest)
    return;

  const background = desktopBackgroundRead(call);

  if (!background) return;

  // Use the same lock sample and redacted request for route selection and authorization.
  const request = stdio.backgroundRequest(background);

  return "input" in request && request.input.locked ? { call: background, request } : undefined;
}

async function handle(
  endpoint: Endpoint,
  options: LocalAutomationMcpOptions,
  rpc: Rpc,
  requestSignal: AbortSignal,
): Promise<Response> {
  if (rpc.id === undefined) {
    // Automation uses the worker's fixed scope. Rejecting a roots update disconnects ACP clients.
    if (rpc.method === "notifications/initialized" || rpc.method === "notifications/roots/list_changed")
      return new Response(null, { status: 202 });

    if (rpc.method !== "notifications/cancelled") return new Response(null, { status: 400 });
    const cancellation = Cancellation.safeParse(rpc.params);

    if (!cancellation.success) return new Response(null, { status: 400 });
    endpoint.pending.get(cancellation.data.requestId)?.abort();

    return new Response(null, { status: 202 });
  }

  if (endpoint.pending.has(rpc.id)) return failure(rpc.id, -32600, "Duplicate request id");

  if (endpoint.pending.size >= MAX_PENDING) return failure(rpc.id, -32000, "Too many local automation requests");

  if (!["initialize", "ping", "tools/list", "tools/call"].includes(rpc.method))
    return failure(rpc.id, -32601, "Unknown method");
  const controller = new AbortController();
  endpoint.pending.set(rpc.id, controller);
  const signal = AbortSignal.any([requestSignal, controller.signal]);
  let finish: (() => void) | undefined;

  try {
    if (rpc.method === "ping") return reply(rpc.id, {});

    if (rpc.method === "initialize") {
      if ("stdio" in endpoint.backend) await endpoint.backend.stdio.initialize(signal);
      const requestedVersion = rpc.params?.["protocolVersion"];
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.find((version) => version === requestedVersion);

      return reply(rpc.id, {
        protocolVersion: protocolVersion ?? LATEST_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: endpoint.name, version: "1" },
      });
    }

    if (rpc.method === "tools/list") {
      const catalog =
        "stdio" in endpoint.backend
          ? await endpoint.backend.stdio.list(signal)
          : { tools: endpoint.backend.routed.tools };

      if (endpoint.name === "agent_desktop" && options.elevatedInput) {
        catalog.tools = catalog.tools.filter((item) => !elevatedTools.some((tool) => tool.name === item.name));
        catalog.tools.push(...elevatedTools);
      }

      options.toolsListed?.(endpoint.name, catalog.tools);

      return reply(rpc.id, catalog);
    }

    const params = ToolCall.safeParse(rpc.params);

    if (!params.success) return failure(rpc.id, -32602, "Invalid tool arguments");

    if ("routed" in endpoint.backend) {
      const result = await endpoint.backend.routed.call(params.data, signal);

      return reply(rpc.id, result, MAX_ROUTED_DEVICE_RESULT_BYTES);
    }

    const { stdio, scope } = endpoint.backend;
    const authorization = Bun.randomUUIDv7();
    let effective: AutomationCall;
    let route: ReturnType<typeof lockedDesktopRoute>;

    try {
      effective = bindAutomationCall(params.data, scope);

      if (endpoint.name === "agent_desktop" && elevatedTools.some((tool) => tool.name === effective.name)) {
        if (!options.elevatedInput) return failure(rpc.id, -32601, "Elevated input unavailable");

        return reply(rpc.id, await options.elevatedInput.call(effective, signal));
      }

      route = lockedDesktopRoute(endpoint.name, scope, stdio, params.data);
      effective = route?.call ?? (await stdio.bindDefaults(effective, signal));
    } catch (error) {
      return failure(rpc.id, -32602, error instanceof Error ? error.message : "Invalid automation arguments");
    }

    try {
      const request = route?.request ?? authorizationInput(endpoint.name, stdio, effective);

      if ("refusal" in request) return reply(rpc.id, request.refusal);

      const grant = options.authorize(
        endpoint.name,
        effective.name,
        JSON.stringify(request.input),
        signal,
        authorization,
      );

      await abortable(
        grant.then((complete) => {
          // A grant can arrive after a cancelled HTTP request has already returned.
          if (!complete) return;

          if (signal.aborted) complete();
          else finish = complete;
        }),
        signal,
      );
      signal.throwIfAborted();
    } catch (error) {
      if (signal.aborted) return failure(rpc.id, -32001, "Local automation request cancelled");

      if (
        endpoint.name === "agent_desktop" &&
        effective.name === BACKGROUND &&
        error instanceof Error &&
        error.message === LOCKED_USE_OFF
      )
        return failure(rpc.id, -32001, LOCKED_USE_OFF + " Tell the owner and do not retry.");

      return failure(rpc.id, -32001, "Local automation denied");
    }

    const result = await stdio.call(effective, signal, options.context?.(authorization));

    if (
      endpoint.name === "agent_desktop" &&
      options.elevatedInput &&
      result?.isError &&
      result.content.some(
        (block) => block.type === "text" && block.text.includes("UIPI") && block.text.includes("PERM_DENIED"),
      )
    ) {
      result.content.push({
        type: "text",
        text: "For this elevated Windows app, use desktop_request_elevated_input with its window_id to request access. Never retry a denial.",
      });
    }

    return result ? reply(rpc.id, result) : failure(rpc.id, -32601, "Unknown tool");
  } catch {
    return failure(rpc.id, -32603, signal.aborted ? "Local automation request cancelled" : "Local automation failed");
  } finally {
    finish?.();
    endpoint.pending.delete(rpc.id);
  }
}
