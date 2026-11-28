import { AcpConnection } from "./connection.ts";
import { EventStream, AcpError } from "./event-stream.ts";
import { negotiate } from "./initialize.ts";
import { sessionSelect } from "./session-config.ts";
import { V2Prompt } from "./v2-prompt.ts";
import { configOptions, sessionParams } from "./v2-session.ts";
import { normalizeUpdate, permissionRequest } from "./v2-updates.ts";
import { isCount, isText, isWireObject, object, string } from "./wire.ts";
import type {
  ClientCallbacks,
  ConfigOption,
  Content,
  InitializeResult,
  McpServer,
  PermissionRequest,
  PermissionResult,
  PromptEvent,
  SessionResult,
  SessionUpdate,
  WireObject,
  WireValue,
} from "./types.ts";

export * from "./types.ts";

export { sessionSelect } from "./session-config.ts";

export { AcpError } from "./event-stream.ts";

type ReadTextFileParams = Parameters<NonNullable<ClientCallbacks["readTextFile"]>>[0];

type WriteTextFileParams = Parameters<NonNullable<ClientCallbacks["writeTextFile"]>>[0];

const cancelled = { outcome: { outcome: "cancelled" } } as const;

export class AcpClient extends AcpConnection {
  readonly #callbacks = new AbortController();
  readonly #streams = new Map<string, EventStream>();
  readonly #permissions = new Map<string | number, { sessionId: string; controller: AbortController }>();
  readonly #cancellations = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #config = new Map<string, ConfigOption[]>();
  #initialized: InitializeResult | undefined;
  #initializing: Promise<InitializeResult> | undefined;

  get capabilities(): InitializeResult | undefined {
    return this.#initialized;
  }
  get canRestore(): boolean {
    const capabilities = this.#initialized?.agentCapabilities;

    return capabilities?.loadSession === true || isWireObject(capabilities?.sessionCapabilities?.resume);
  }
  get #v2(): boolean {
    return this.#initialized?.protocolVersion === 2;
  }

  initialize(): Promise<InitializeResult> {
    if (this.closed) return Promise.reject(new AcpError("ACP connection is closed"));

    // One handshake per connection, including concurrent callers and an explicit legacy retry.
    return (this.#initializing ??= negotiate(this, this.options).then(
      (info) => {
        this.#initialized = info;

        return info;
      },
      (cause: Error) => {
        this.#initializing = undefined;
        throw cause;
      },
    ));
  }

  authenticate(methodId: string, meta?: WireObject): Promise<WireValue | undefined> {
    if (
      this.#v2 &&
      !this.#initialized?.authMethods?.some((method) => method.id === methodId && method.type === "agent")
    )
      return Promise.reject(new AcpError("This ACP login method does not support auth/login"));

    return this.request(this.#v2 ? "auth/login" : "authenticate", { methodId, ...(meta && { _meta: meta }) });
  }

  newSession(cwd: string, mcpServers: McpServer[] = [], meta?: WireObject): Promise<SessionResult> {
    return this.#setup("new", cwd, mcpServers, undefined, meta);
  }
  loadSession(sessionId: string, cwd: string, mcpServers: McpServer[] = []): Promise<SessionResult> {
    if (this.#initialized?.agentCapabilities?.loadSession !== true)
      return Promise.reject(new AcpError("The ACP agent does not support session/load"));

    return this.#setup("load", cwd, mcpServers, sessionId);
  }
  restoreSession(sessionId: string, cwd: string, mcpServers: McpServer[] = []): Promise<SessionResult> {
    if (!this.#v2 && this.#initialized?.agentCapabilities?.loadSession === true)
      return this.loadSession(sessionId, cwd, mcpServers);

    if (this.canRestore) return this.#setup("resume", cwd, mcpServers, sessionId);

    return Promise.reject(new AcpError("The installed ACP agent cannot reopen an existing session"));
  }
  async #setup(
    action: "new" | "load" | "resume",
    cwd: string,
    servers: McpServer[],
    sessionId?: string,
    meta?: WireObject,
  ): Promise<SessionResult> {
    const replay = this.#v2 && action === "load";
    const method = replay ? "session/resume" : `session/${action}`;

    const params =
      this.#initialized?.protocolVersion === 2
        ? sessionParams(cwd, servers, this.#initialized)
        : { cwd, mcpServers: servers };

    return this.exchange(
      method,
      {
        ...params,
        ...(sessionId !== undefined && { sessionId }),
        ...(replay && { replayFrom: { type: "start" } }),
        ...(meta && { _meta: meta }),
      },
      (value) => this.#sessionResult(value, sessionId),
    );
  }

  #sessionResult(value: WireValue | undefined, sessionId: string | undefined): SessionResult {
    const result = object(value, "session details");
    const returned = result["sessionId"];

    if (sessionId !== undefined && returned !== undefined && returned !== sessionId)
      throw new AcpError("ACP agent returned a different session ID");

    const id = sessionId ?? returned;

    if (!isText(id) || !id) throw new AcpError("ACP agent returned no session ID");

    if (this.#v2) {
      const options = result["configOptions"] === undefined ? [] : configOptions(result["configOptions"]);
      this.#config.set(id, options);

      return { ...result, sessionId: id, configOptions: options };
    }

    // SAFETY: The session ID is verified above; optional v1 models/modes and vendor extensions pass through untouched.
    return { ...result, sessionId: id } as SessionResult;
  }

  setMode(sessionId: string, modeId: string): Promise<WireValue | undefined> {
    if (this.#v2) return this.#select(sessionId, "mode", modeId);

    return this.request("session/set_mode", { sessionId, modeId });
  }
  setModel(sessionId: string, modelId: string): Promise<WireValue | undefined> {
    if (this.#v2) return this.#select(sessionId, "model", modelId);

    return this.request("session/set_model", { sessionId, modelId });
  }
  async #select(sessionId: string, category: string, value: string): Promise<WireValue | undefined> {
    const option = sessionSelect({ configOptions: this.#config.get(sessionId) ?? [] }, category);

    if (!option?.options.some((row) => row.value === value))
      throw new AcpError(`The ACP agent did not offer this ${category}`);
    await this.setConfigOption(sessionId, option.id, value);

    return {};
  }
  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<{ configOptions: ConfigOption[] }> {
    const params = { sessionId, configId, value, ...(!isText(value) && { type: "boolean" }) };

    if (!this.#v2) return this.request("session/set_config_option", params);

    return this.exchange("session/set_config_option", { type: "id", ...params }, (value) => {
      const result = object(value, "config result");
      const options = configOptions(result["configOptions"]);
      this.#config.set(sessionId, options);

      return { ...result, configOptions: options };
    });
  }

  cancel(sessionId: string): Promise<void> {
    if (!this.#v2) this.#abortPermissions(sessionId);
    const stream = this.#streams.get(sessionId);

    if (stream && !stream.done && !this.#cancellations.has(sessionId))
      this.#cancellations.set(
        sessionId,
        setTimeout(() => {
          if (!stream.done) this.fail(new AcpError("The ACP agent did not acknowledge cancellation"));
        }, this.options.cancelTimeoutMs ?? 5000),
      );

    return this.notify("session/cancel", { sessionId });
  }

  async *prompt(sessionId: string, prompt: Content[], signal?: AbortSignal): AsyncGenerator<PromptEvent> {
    if (this.#streams.has(sessionId)) throw new AcpError("A prompt is already running in this session");

    if (signal?.aborted) throw new AcpError("Prompt cancelled");

    if (this.#v2) {
      if (!this.canRestore) throw new AcpError("The ACP agent does not support sessions");
      const capabilities = this.#initialized?.agentCapabilities?.promptCapabilities;

      for (const { type } of prompt) {
        const capability = type === "resource" ? "embeddedContext" : type;

        if (capability !== "text" && capability !== "resource_link" && !capabilities?.[capability])
          throw new AcpError(`The ACP agent does not support ${type} prompt content`);
      }
    }

    const timeout = this.options.promptTimeoutMs ?? 30 * 60_000;
    const limit = this.options.maxQueuedEvents ?? 4096;
    const fail = (error: Error) => this.fail(error);

    const stream = this.#v2
      ? new V2Prompt(limit, fail, timeout, (error) => this.remoteError(error))
      : new EventStream(limit, fail);

    this.#streams.set(sessionId, stream);

    const abort = () => {
      void this.cancel(sessionId).catch(() => {});
    };

    signal?.addEventListener("abort", abort, { once: true });

    void this.exchange(
      "session/prompt",
      { sessionId, prompt },
      (result) => {
        if (stream instanceof V2Prompt) stream.accept(result);
        else {
          const response = object(result, "session/prompt result");
          stream.push({ ...response, type: "complete", stopReason: string(response["stopReason"], "stopReason") });
          stream.end();
        }
      },
      timeout,
    ).catch((cause: Error) => {
      if (stream instanceof V2Prompt && cause instanceof AcpError && cause.code === -32800) {
        stream.push({ type: "complete", stopReason: "cancelled" });
        stream.end();
      } else stream.end(cause);
    });

    let completed = false;

    try {
      for await (const event of stream) {
        if (event.type === "complete") completed = true;
        yield event;
      }
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#streams.delete(sessionId);
      this.#abortPermissions(sessionId);
      clearTimeout(this.#cancellations.get(sessionId));
      this.#cancellations.delete(sessionId);

      if (!completed && !this.closed) await this.dispose();
    }
  }

  protected override onClose(error: Error): void {
    this.#callbacks.abort();

    for (const pending of this.#permissions.values()) pending.controller.abort();

    for (const stream of this.#streams.values()) stream.end(error);

    for (const timer of this.#cancellations.values()) clearTimeout(timer);
    this.#cancellations.clear();
  }

  #foreground(sessionId: string): EventStream | undefined {
    const stream = this.#streams.get(sessionId);

    if (stream?.done || (stream instanceof V2Prompt && stream.foregroundEnded)) return undefined;

    return stream;
  }

  protected override onNotification(method: string, params: WireValue | undefined): void {
    if (method === "$/cancel_request") {
      const id = object(params, "cancel_request")["requestId"];

      if (isText(id) || isCount(id)) this.#permissions.get(id)?.controller.abort();

      return;
    }

    if (method !== "session/update") return;
    const notification = object(params, "session/update");
    const sessionId = string(notification["sessionId"], "sessionId");
    const row = object(notification["update"], "session/update.update");
    const stream = this.#foreground(sessionId);

    if (this.#v2 && row["sessionUpdate"] === "config_option_update") {
      const options = configOptions(row["configOptions"]);

      if (this.#config.has(sessionId)) this.#config.set(sessionId, options);
      stream?.push({
        type: "update",
        update: { ...row, sessionUpdate: "config_option_update", configOptions: options },
      });

      return;
    }

    if (!stream) return;

    if (stream instanceof V2Prompt && row["sessionUpdate"] === "state_update") {
      stream.state(row);

      return;
    }

    // SAFETY: v1 session/update carries a SessionUpdate; v1 consumers also preserve unknown update kinds.
    const update = stream instanceof V2Prompt ? normalizeUpdate(row, stream.tools) : (row as SessionUpdate);

    if (update.sessionUpdate === "tool_call") this.options.onToolCall?.(sessionId, update);
    stream.push({ type: "update", update });
  }

  protected override async onRequest(
    id: string | number,
    method: string,
    params: WireValue | undefined,
  ): Promise<WireValue | undefined> {
    const cb = this.options.callbacks;

    if (method === "session/request_permission") {
      const row = object(params, "permission");
      const sessionId = string(row["sessionId"], "permission sessionId");
      const stream = this.#foreground(sessionId);

      if (!cb?.requestPermission || !stream || this.#cancellations.has(sessionId)) return cancelled;

      // SAFETY: v1 defines the callback's PermissionRequest shape. v2 uses a subject and gets decoded separately.
      const request =
        stream instanceof V2Prompt ? permissionRequest(id, row, stream.tools) : (row as PermissionRequest);

      if (stream instanceof V2Prompt && request.options.length === 0) return cancelled;
      const controller = new AbortController();
      this.#permissions.set(id, { sessionId, controller });

      const aborted = new Promise<PermissionResult>((resolve) =>
        controller.signal.addEventListener("abort", () => resolve(cancelled), { once: true }),
      );

      try {
        return await Promise.race([aborted, cb.requestPermission(request, controller.signal)]);
      } finally {
        this.#permissions.delete(id);
      }
    }

    if (this.#initialized?.protocolVersion === 1) {
      if (method === "fs/read_text_file" && cb?.readTextFile) {
        // SAFETY: ACP v1 defines these params for fs/read_text_file.
        return cb.readTextFile(params as ReadTextFileParams);
      }

      if (method === "fs/write_text_file" && cb?.writeTextFile) {
        // SAFETY: ACP v1 defines these params for fs/write_text_file.
        return cb.writeTextFile(params as WriteTextFileParams);
      }

      if (method.startsWith("terminal/") && cb?.terminal) return cb.terminal(method, params, this.#callbacks.signal);
    }

    throw new AcpError("Unsupported client method", -32601);
  }

  #abortPermissions(sessionId: string): void {
    for (const pending of this.#permissions.values()) if (pending.sessionId === sessionId) pending.controller.abort();
  }
}
