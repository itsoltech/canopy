import { AgentTool } from "@canopy/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  CallToolResultSchema,
  ListToolsResultSchema,
  type ListToolsRequest,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { abortable, MAX_BYTES, requestDeadline, STDIO_TIMEOUT_MS } from "./protocol.ts";
import { desktopDispatch, desktopDefaultApp, needsDesktopForeground } from "./desktop-policy.ts";
import { BACKGROUND, type BackgroundRequest } from "./desktop-background.ts";
import type { InputChannel } from "./elevated-input.ts";
import { nativeBrowserCall } from "./browser-policy.ts";
import { configureBrowser, type BrowserLaunch } from "../agent-tools/browser-launch.ts";
import { automationCatalog } from "./policy.ts";
import type { AutomationCall, AutomationContext, AutomationScope } from "./session-policy.ts";

export interface LocalAutomationServer {
  name: string;
  command: string;
  args: readonly string[];
  readonly scope?: AutomationScope;
  readonly browserLaunch?: BrowserLaunch;
  readonly openInput?: ((hwnd: string) => InputChannel) | undefined;
  /** Bind native session state access to the same environment that the child actually receives. */
  readonly configure?: (env: Readonly<Record<string, string>>) => Pick<LocalAutomationServer, "prepare" | "managed">;
  readonly prepare?: (tool: string, signal: AbortSignal) => Promise<void>;
  readonly env?: Readonly<{ AGENT_BROWSER_SESSION?: string; AGENT_DEVICE_SESSION?: string }>;
  readonly managed?: {
    tools: Tool[];
    canForeground?(): boolean;
    backgroundRequest?(params: AutomationCall): BackgroundRequest;
    catalog?(tools: Tool[]): Tool[];
    call(
      params: AutomationCall,
      signal: AbortSignal,
      next: (
        params: AutomationCall,
        signal: AbortSignal,
        active?: () => boolean,
      ) => Promise<CallToolResult | undefined>,
      context?: AutomationContext,
    ): Promise<CallToolResult | undefined>;
  };
}

/** The SDK also closes on framing failures; join that shutdown rather than racing a second close. */
class AutomationTransport extends StdioClientTransport {
  private closing: Promise<void> | undefined;

  override close(): Promise<void> {
    this.closing ??= super.close();

    return this.closing;
  }
}

/** One lazily started, isolated stdio process for one approved local executable. */
export class AutomationStdio {
  private readonly client = new Client({ name: "Canopy", version: "1" });
  private readonly transport: AutomationTransport;
  private readonly stopped = new AbortController();
  private readonly exited = Promise.withResolvers<void>();
  private childStarted = false;
  private connected: Promise<void> | undefined;
  private catalog: Promise<{ tools: Tool[] }> | undefined;
  private closing: Promise<void> | undefined;
  private readonly scope: AutomationScope | undefined;
  private readonly browserLaunch: BrowserLaunch | undefined;
  private readonly childEnv: Record<string, string>;
  private readonly prepare: LocalAutomationServer["prepare"];
  private readonly managed: LocalAutomationServer["managed"];
  private readonly headless?: AutomationStdio;
  readonly backgroundRequest: NonNullable<LocalAutomationServer["managed"]>["backgroundRequest"];

  constructor(
    server: LocalAutomationServer,
    env: Record<string, string>,
    private readonly installTimeoutMs?: number,
  ) {
    this.scope = server.scope;
    // The SDK merges its default environment even with an explicit env. Mask omitted values.
    const isolatedEnv = Object.fromEntries(DEFAULT_INHERITED_ENV_VARS.map((key) => [key, ""]));

    // On Windows a blank SDK default can shadow a supplied key written with different casing.
    for (const [key, value] of Object.entries(env))
      isolatedEnv[process.platform === "win32" ? key.toUpperCase() : key] = value;

    // MCP session defaults belong to this descriptor, never to the worker's ambient environment.
    delete isolatedEnv["AGENT_BROWSER_SESSION"];
    delete isolatedEnv["AGENT_DEVICE_SESSION"];

    if (server.env?.AGENT_BROWSER_SESSION !== undefined)
      isolatedEnv["AGENT_BROWSER_SESSION"] = server.env.AGENT_BROWSER_SESSION;

    if (server.env?.AGENT_DEVICE_SESSION !== undefined)
      isolatedEnv["AGENT_DEVICE_SESSION"] = server.env.AGENT_DEVICE_SESSION;
    const launch = server.browserLaunch;
    this.browserLaunch = launch;

    if (launch) configureBrowser(isolatedEnv, launch);
    const configured = server.configure?.(isolatedEnv) ?? server;
    this.managed = configured.managed;
    this.backgroundRequest = this.managed?.backgroundRequest;
    this.prepare = configured.prepare;

    // Both transports use the same fixed session. Mode is chosen per action, never toggled globally.
    if (
      server.scope?.tool === AgentTool.DESKTOP &&
      server.args.includes("--headed") &&
      this.managed?.tools.some((tool) => tool.name === BACKGROUND)
    ) {
      this.headless = new AutomationStdio(
        {
          command: server.command,
          name: server.name,
          scope: server.scope,
          args: server.args.filter((arg) => arg !== "--headed"),
          ...(this.prepare && { prepare: this.prepare }),
        },
        env,
      );
    }

    this.childEnv = isolatedEnv;
    this.transport = new AutomationTransport({
      command: server.command,
      args: [...server.args],
      env: isolatedEnv,
      stderr: "ignore",
      maxBufferSize: MAX_BYTES,
    });
    this.transport.onclose = () => this.exited.resolve();
  }

  async initialize(signal: AbortSignal): Promise<void> {
    this.stopped.signal.throwIfAborted();
    this.connected ??= this.connect();
    await abortable(this.connected, signal);
    signal.throwIfAborted();
  }

  private async connect(): Promise<void> {
    const deadline = requestDeadline([this.stopped.signal], STDIO_TIMEOUT_MS);

    // The child starts now, possibly after the Mac locked: give it the launch mode of this moment.
    if (this.browserLaunch) configureBrowser(this.childEnv, this.browserLaunch);

    try {
      const connecting = this.client.connect(this.transport, { signal: deadline.signal, timeout: STDIO_TIMEOUT_MS });
      this.childStarted = this.transport.pid !== null;
      await abortable(connecting, deadline.signal);
      deadline.signal.throwIfAborted();
    } catch {
      await this.close();
      throw new Error("Local automation initialization failed");
    } finally {
      deadline.dispose();
    }
  }

  async list(signal: AbortSignal): Promise<{ tools: Tool[] }> {
    const catalog = await this.listUpstream(signal);
    const tools = new Map(catalog.tools.map((tool) => [tool.name, tool]));

    for (const tool of this.managed?.tools ?? []) tools.set(tool.name, tool);

    const merged = [...tools.values()];

    return { tools: this.managed?.catalog?.(merged) ?? merged };
  }

  private async listUpstream(signal: AbortSignal): Promise<{ tools: Tool[] }> {
    await this.initialize(signal);
    this.catalog ??= this.loadTools();

    return abortable(this.catalog, signal);
  }

  private async loadTools(): Promise<{ tools: Tool[] }> {
    const deadline = requestDeadline([this.stopped.signal], STDIO_TIMEOUT_MS);
    const tools: Tool[] = [];
    let cursor: string | undefined;
    let size = 0;

    try {
      for (let page = 0; page < 32; page++) {
        const request: ListToolsRequest = { method: "tools/list" };

        if (cursor) request.params = { cursor };

        const result = await this.client.request(request, ListToolsResultSchema, {
          signal: deadline.signal,
          timeout: STDIO_TIMEOUT_MS,
        });

        size += Buffer.byteLength(JSON.stringify(result));

        if (size > MAX_BYTES) throw new Error("Local automation catalog too large");
        tools.push(...result.tools);
        cursor = result.nextCursor;

        if (!cursor) return { tools: automationCatalog(tools, this.scope) };
      }

      throw new Error("Local automation catalog has too many pages");
    } finally {
      deadline.dispose();
    }
  }

  /** Resolve schema-aware fallback targets before gateway authorization and activity publication. */
  async bindDefaults(params: AutomationCall, signal: AbortSignal): Promise<AutomationCall> {
    if (params.name === BACKGROUND || this.scope?.tool !== AgentTool.DESKTOP || !this.scope.defaults?.desktop?.app)
      return params;
    const catalog = await this.listUpstream(signal);
    const tool = catalog.tools.find((item) => item.name === params.name);

    return tool ? desktopDefaultApp(params, tool, this.scope.defaults.desktop.app) : params;
  }

  async call(
    params: AutomationCall,
    signal: AbortSignal,
    context?: AutomationContext,
  ): Promise<CallToolResult | undefined> {
    const requestSignal = AbortSignal.any([signal, this.stopped.signal]);
    requestSignal.throwIfAborted();
    const mode = this.headless ? desktopDispatch(params) : "default";
    const upstream = mode === "default" ? this : (this.headless ?? this);

    if (this.managed)
      return abortable(
        this.managed.call(
          params,
          requestSignal,
          async (nextParams, nextSignal, active) => {
            const dispatch = AbortSignal.any([requestSignal, nextSignal]);
            const result = await upstream.callUpstream(nextParams, dispatch, active);

            // Only the original authorized ref action can use the foreground. Never replay a
            // batch, cursor observation or a native step inside desktop_background.
            if (
              mode !== "backgroundFirst" ||
              nextParams !== params ||
              !result ||
              !needsDesktopForeground(params, result)
            )
              return result;

            const allowed = () =>
              !dispatch.aborted &&
              (!active || active()) &&
              !!context?.desktopLive?.() &&
              !!this.managed?.canForeground?.();

            if (!allowed()) return result;

            return (await this.callUpstream(params, dispatch, allowed)) ?? result;
          },
          context,
        ),
        requestSignal,
      );

    return this.callUpstream(params, requestSignal);
  }

  private async callUpstream(
    params: AutomationCall,
    signal: AbortSignal,
    active?: () => boolean,
  ): Promise<CallToolResult | undefined> {
    const catalog = await this.listUpstream(signal);

    const tool = catalog.tools.find((item) => item.name === params.name);

    if (!tool) return undefined;
    signal.throwIfAborted();
    await this.prepare?.(params.name, signal);
    signal.throwIfAborted();

    // Lazy startup and native session preparation may outlast a background approval.
    if (active && !active()) return undefined;
    const defaultTimeout = this.scope?.tool === AgentTool.DEVICE ? 90_000 : STDIO_TIMEOUT_MS;
    const installTimeout = params.name === "install" || params.name === "reinstall" ? this.installTimeoutMs : undefined;

    const headed = Boolean(this.browserLaunch && this.browserLaunch.mode !== "headless");
    const native = this.scope?.tool === AgentTool.BROWSER ? nativeBrowserCall(params, headed) : params;

    const result = await this.client.request({ method: "tools/call", params: native }, CallToolResultSchema, {
      signal,
      timeout: installTimeout ?? defaultTimeout,
    });

    if (params.name === "agent_browser_close" && !result.isError) this.browserLaunch?.release();

    return result;
  }

  close(): Promise<void> {
    this.stopped.abort();
    this.closing ??= this.shutdown();

    return this.closing;
  }

  private async shutdown(): Promise<void> {
    try {
      await Promise.all([this.client.close(), this.headless?.close()]);
    } finally {
      await this.transport.close();

      if (this.childStarted) {
        const deadline = requestDeadline([], 1_000);

        try {
          await abortable(this.exited.promise, deadline.signal);
        } finally {
          deadline.dispose();
        }
      }
    }
  }
}
