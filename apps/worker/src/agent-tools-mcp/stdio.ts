import { AgentTool } from "@canopy/contracts";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_INHERITED_ENV_VARS, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  CallToolResultSchema,
  ListToolsResultSchema,
  type ListToolsRequest,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { abortable, MAX_BYTES, requestDeadline, STDIO_TIMEOUT_MS } from "./protocol.ts";
import { desktopDispatch, desktopDefaultApp } from "./desktop-policy.ts";
import { desktopFallback, desktopGuidance } from "./desktop-recovery.ts";
import { BACKGROUND, type BackgroundRequest } from "./desktop-background.ts";
import type { InputChannel } from "./elevated-input.ts";
import { nativeBrowserCall } from "./browser-policy.ts";
import { configureBrowser, type BrowserLaunch } from "../agent-tools/browser-launch.ts";
import { automationCatalog } from "./policy.ts";
import { StdioProcess } from "./stdio-process.ts";
import type { AutomationCall, AutomationContext, AutomationScope } from "./session-policy.ts";

export interface LocalAutomationServer {
  name: string;
  command: string;
  args: readonly string[];
  readonly scope?: AutomationScope;
  readonly idleTimeoutMs?: number;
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

const DISCOVERY_IDLE_MS = 5_000;
const CALL_IDLE_MS = 30_000;

function expiredGrant(): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: "The automation authorization ended. Check the current turn." }],
  };
}

/** The endpoint owns its private catalog and native session independently of the stdio child. */
export class AutomationStdio {
  private readonly stopped = new AbortController();
  private readonly params: StdioServerParameters;
  private readonly idleMs?: { discovery: number; call: number };
  private child: StdioProcess | undefined;
  private retiring: Promise<void> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private users = 0;
  private initialized = false;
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

    // Browser and Desktop forward calls to a separate native session. Device owns its own lifecycle.
    if (server.scope?.tool === AgentTool.BROWSER || server.scope?.tool === AgentTool.DESKTOP)
      this.idleMs = {
        discovery: server.idleTimeoutMs ?? DISCOVERY_IDLE_MS,
        call: server.idleTimeoutMs ?? CALL_IDLE_MS,
      };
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
    if (server.scope?.tool === AgentTool.DESKTOP && server.args.includes("--headed") && this.backgroundRequest) {
      this.headless = new AutomationStdio(
        {
          command: server.command,
          name: server.name,
          scope: server.scope,
          ...(server.idleTimeoutMs !== undefined && { idleTimeoutMs: server.idleTimeoutMs }),
          args: server.args.filter((arg) => arg !== "--headed"),
          ...(this.prepare && { prepare: this.prepare }),
        },
        env,
      );
    }

    this.childEnv = isolatedEnv;
    this.params = {
      command: server.command,
      args: [...server.args],
      env: isolatedEnv,
      stderr: "ignore",
      maxBufferSize: MAX_BYTES,
    };
  }

  async initialize(signal: AbortSignal): Promise<void> {
    this.stopped.signal.throwIfAborted();
    signal.throwIfAborted();

    if (this.initialized) return;

    await this.withClient(signal, "discovery", async () => {});
  }

  private async withClient<T>(
    signal: AbortSignal,
    usage: "call" | "discovery",
    run: (client: Client) => Promise<T>,
  ): Promise<T> {
    // A caller can arrive while the previous child's stdin is draining. Never overlap children.
    if (this.retiring) await abortable(this.retiring, signal);
    this.stopped.signal.throwIfAborted();
    signal.throwIfAborted();

    if (!this.child) {
      // The Mac may have locked since the previous process started.
      if (this.browserLaunch) configureBrowser(this.childEnv, this.browserLaunch);
      this.child = new StdioProcess(this.params, this.stopped.signal);
    }

    const child = this.child;
    clearTimeout(this.idleTimer);
    this.users++;

    try {
      await abortable(child.ready, signal);
      signal.throwIfAborted();
      this.stopped.signal.throwIfAborted();
      this.initialized = true;

      return await run(child.client);
    } finally {
      this.users--;

      if (!this.users && this.child === child && this.idleMs) {
        this.idleTimer = setTimeout(() => this.retire(), this.idleMs[usage]);
        this.idleTimer.unref();
      }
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
    this.stopped.signal.throwIfAborted();
    signal.throwIfAborted();
    // Discovery is shared by all requests, even if the first HTTP client disconnects.
    this.catalog ??= this.withClient(this.stopped.signal, "discovery", (client) => this.loadTools(client)).catch(
      (error: Error) => {
        this.catalog = undefined;
        throw error;
      },
    );

    return abortable(this.catalog, signal);
  }

  private async loadTools(client: Client): Promise<{ tools: Tool[] }> {
    const deadline = requestDeadline([this.stopped.signal], STDIO_TIMEOUT_MS);
    const tools: Tool[] = [];
    let cursor: string | undefined;
    let size = 0;

    try {
      for (let page = 0; page < 32; page++) {
        const request: ListToolsRequest = { method: "tools/list" };

        if (cursor) request.params = { cursor };

        const result = await client.request(request, ListToolsResultSchema, {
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
    const mode = this.backgroundRequest ? desktopDispatch(params) : "default";
    const upstream = mode === "default" ? this : (this.headless ?? this);
    const live = context?.desktopLive ?? context?.browserLive;

    if (this.managed)
      return abortable(
        this.managed.call(
          params,
          requestSignal,
          async (nextParams, nextSignal, active) => {
            const dispatch = AbortSignal.any([requestSignal, nextSignal]);
            const result = await upstream.callUpstream(nextParams, dispatch, active, live);

            if (!result?.isError || mode === "default") return result;
            const failure = desktopFallback(nextParams, result);

            if (!failure) return result;

            // An explicit background action consumes its snapshot. Only suggest a
            // separately authorized action, never switch modes inside that call.
            if (params.name === BACKGROUND) {
              const action = params.arguments["action"];

              if (
                (action !== "click" && action !== "set_value") ||
                nextParams.name !== "desktop_" + action ||
                !context?.background ||
                !active?.()
              )
                return result;

              if (context.background.locked) return desktopGuidance(failure, "locked");

              if (!this.headless) return desktopGuidance(failure, "disabled");

              return this.managed?.canForeground?.() ? desktopGuidance(failure, action) : result;
            }

            // Only the original qualified action, never a batch or cursor observation.
            if (mode !== "backgroundFirst" || nextParams !== params) return result;
            const { reason } = failure;

            if (!this.headless) return desktopGuidance(failure, reason === "foreground" ? "disabled" : reason);

            const allowed = () =>
              !dispatch.aborted &&
              (!active || active()) &&
              !!context?.desktopLive?.() &&
              !!this.managed?.canForeground?.();

            if (!allowed()) return result;
            const retry = await this.callUpstream(params, dispatch, allowed);

            const remaining = retry && desktopFallback(params, retry);

            if (remaining && remaining.reason !== "foreground") return desktopGuidance(remaining, remaining.reason);

            return retry ?? result;
          },
          context,
        ),
        requestSignal,
      );

    return this.callUpstream(params, requestSignal, undefined, live);
  }

  private async callUpstream(
    params: AutomationCall,
    signal: AbortSignal,
    active?: () => boolean,
    live?: () => boolean,
  ): Promise<CallToolResult | undefined> {
    const catalog = await this.listUpstream(signal);

    const tool = catalog.tools.find((item) => item.name === params.name);

    if (!tool) return undefined;

    return this.withClient(signal, "call", async (client) => {
      // The private HTTP connection can outlive the turn or WorkerLink during a cold start.
      if (this.prepare) {
        if (live && !live()) return expiredGrant();
        await this.prepare(params.name, signal);
        signal.throwIfAborted();
      }

      // Check the grant before the per-operation guard, which can reserve browser input.
      if (live && !live()) return expiredGrant();

      if (active && !active()) return undefined;
      const defaultTimeout = this.scope?.tool === AgentTool.DEVICE ? 90_000 : STDIO_TIMEOUT_MS;

      const installTimeout =
        params.name === "install" || params.name === "reinstall" ? this.installTimeoutMs : undefined;

      const headed = Boolean(this.browserLaunch && this.browserLaunch.mode !== "headless");
      const native = this.scope?.tool === AgentTool.BROWSER ? nativeBrowserCall(params, headed) : params;

      const result = await client.request({ method: "tools/call", params: native }, CallToolResultSchema, {
        signal,
        timeout: installTimeout ?? defaultTimeout,
      });

      if (params.name === "agent_browser_close" && !result.isError) this.browserLaunch?.release();

      return result;
    });
  }

  /** Release only unused forwarding processes. A live call always owns its transport until it settles. */
  releaseIdle(): void {
    this.headless?.releaseIdle();

    if (this.users || !this.idleMs) return;
    this.retire();
  }

  private retire(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;

    if (!this.child) return;
    this.retiring = this.child.close();
    this.child = undefined;
    // Close and subsequent calls join this shutdown. Keep a failed exit observable to both.
    void this.retiring.then(
      () => {
        this.retiring = undefined;
      },
      () => {},
    );
  }

  close(): Promise<void> {
    this.stopped.abort();
    this.retire();
    this.closing ??= Promise.all([this.retiring, this.headless?.close()]).then(() => {});

    return this.closing;
  }
}
