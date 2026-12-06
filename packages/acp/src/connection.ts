import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { killProcessTree } from "@canopy/process-governor";
import { AcpError } from "./event-stream.ts";
import { spawnAgent } from "./process.ts";
import type { AcpOptions, WireObject, WireValue } from "./types.ts";
import { isWireObject, isCount, isList, isText } from "./wire.ts";

interface Pending {
  resolve(value: WireValue | undefined): void;
  reject(error: Error): void;
  timer?: ReturnType<typeof setTimeout>;
}

/** One owned CLI process. NDJSON duplex requests stay independent of slow client callbacks. */
export abstract class AcpConnection {
  readonly #process: ChildProcessWithoutNullStreams;
  protected readonly options: AcpOptions;
  readonly #agentName: string;
  readonly #pending = new Map<number, Pending>();
  readonly #exited: Promise<void>;
  #closed: Error | undefined;
  #nextId = 1;
  #writes = Promise.resolve();
  #stderr = "";
  #killTimer: ReturnType<typeof setTimeout> | undefined;
  #reaped = false;
  #windowsKill: Promise<void> | undefined;

  constructor(options: AcpOptions) {
    this.options = options;
    this.#agentName = options.agentName ?? "ACP agent";
    this.#process = spawnAgent(options);
    this.#exited = new Promise((resolve) => {
      this.#process.once("close", (code, signal) => {
        this.fail(new AcpError(`${this.#agentName} exited (${signal ?? code})`));
        this.#kill("SIGKILL");
        this.#reaped = true;
        clearTimeout(this.#killTimer);
        resolve();
      });
    });
    this.#process.on("error", () => this.fail(new AcpError(`Cannot start ${this.#agentName} CLI`)));
    this.#process.stdin.on("error", () => this.fail(new AcpError(`${this.#agentName} stdin closed`)));
    this.#process.stderr.setEncoding("utf8");
    // Keep a bounded raw tail, redact only when read: a secret can span data chunks.
    this.#process.stderr.on("data", (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-16_384);
    });
    void this.#read();
  }

  get stderr(): string {
    return this.#redact(this.#stderr);
  }
  get pid(): number | undefined {
    return this.#process.pid;
  }
  get closed(): boolean {
    return !!this.#closed;
  }
  get exited(): Promise<void> {
    return this.#exited;
  }

  request<T = WireValue | undefined>(
    method: string,
    params: WireObject,
    timeoutMs = this.options.requestTimeoutMs ?? 30_000,
  ): Promise<T> {
    // SAFETY: Callers supply the result type for their JSON-RPC method.
    return this.exchange(method, params, (value) => value as T, timeoutMs);
  }

  /** Apply state changes on the response frame, before the next notification on stdout. */
  protected exchange<T>(
    method: string,
    params: WireObject,
    read: (value: WireValue | undefined) => T,
    timeoutMs: number | null = this.options.requestTimeoutMs ?? 30_000,
  ): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed);
    const id = this.#nextId++;

    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => this.fail(new AcpError(`ACP ${method} timed out`)), timeoutMs);

      this.#pending.set(id, {
        resolve(value) {
          try {
            resolve(read(value));
          } catch (cause) {
            reject(cause);
          }
        },
        reject,
        ...(timer && { timer }),
      });
      void this.#send({ id, method, params }).catch((error: Error) => this.fail(error));
    });
  }

  async dispose(): Promise<void> {
    this.fail(new AcpError("ACP client disposed"));
    await this.#exited;
    await this.#windowsKill;
  }
  async [Symbol.asyncDispose](): Promise<void> {
    await this.dispose();
  }

  #kill(signal: NodeJS.Signals): void {
    const pid = this.#process.pid;

    if (!pid || this.#reaped) return;

    try {
      if (process.platform !== "win32") process.kill(-pid, signal);
      else this.#windowsKill ??= killProcessTree(pid);
    } catch {
      /* already reaped */
    }
  }
  #redact(value: string): string {
    let result = value;

    for (const secret of this.options.secrets ?? []) if (secret) result = result.split(secret).join("[redacted]");

    return result
      .replace(
        /(Bearer\s+|(?:api[_-]?key|access_token|refresh_token|authorization)["\s:=]+)[^\s,}"']+/gi,
        "$1[redacted]",
      )
      .replace(/\b(?:xai-|sk-)[\w-]+/g, "[redacted]");
  }
  protected fail(error: Error): void {
    if (this.#closed) return;
    this.#closed = error;
    this.#killTimer = setTimeout(() => this.#kill("SIGKILL"), 1500);
    this.#killTimer.unref();
    this.onClose(error);

    for (const p of this.#pending.values()) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(error);
    }

    this.#pending.clear();

    this.#kill("SIGTERM");
  }
  #send(message: OutgoingMessage): Promise<void> {
    const write = this.#writes.then(
      () =>
        new Promise<void>((resolve, reject) => {
          if (this.#closed) {
            reject(this.#closed);

            return;
          }

          // The write callback waits for flushing; serializing keeps stdin buffering bounded.
          this.#process.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n", (error) =>
            error ? reject(new AcpError(`${this.#agentName} write failed`)) : resolve(),
          );
        }),
    );

    this.#writes = write.catch(() => {});

    return write;
  }
  async #read(): Promise<void> {
    let buffer = "";
    this.#process.stdout.setEncoding("utf8");

    try {
      for await (const chunk of this.#process.stdout) {
        buffer += chunk;
        let newline: number;

        while ((newline = buffer.indexOf("\n")) >= 0) {
          if (Buffer.byteLength(buffer.slice(0, newline)) > (this.options.maxFrameBytes ?? 16 * 1024 * 1024))
            throw new AcpError("ACP frame limit exceeded");
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);

          if (line.trim()) this.#dispatch(JSON.parse(line));
        }

        if (Buffer.byteLength(buffer) > (this.options.maxFrameBytes ?? 16 * 1024 * 1024))
          throw new AcpError("ACP frame limit exceeded");
      }

      this.fail(new AcpError(buffer.trim() ? "Truncated ACP frame" : `${this.#agentName} stdout closed`));
    } catch (cause) {
      this.fail(cause instanceof AcpError ? cause : new AcpError("Invalid or closed ACP transport"));
    }
  }
  #dispatch(message: WireValue): void {
    if (!isWireObject(message) || message["jsonrpc"] !== "2.0") throw new AcpError("Invalid JSON-RPC envelope");
    const method = message["method"];
    const id = message["id"];

    if (isText(method)) {
      if (id === undefined) this.onNotification(method, message["params"]);
      else if (isText(id) || isCount(id)) {
        void this.onRequest(id, method, message["params"])
          .then(
            (result) => this.#send({ id, result }),
            (cause: Error) =>
              this.#send({
                id,
                error: {
                  code: cause instanceof AcpError ? (cause.code ?? -32603) : -32603,
                  message: "Unsupported or failed client callback",
                },
              }),
          )
          .catch(() => {});
      } else {
        void this.#send({ id: null, error: { code: -32600, message: "Invalid request ID" } }).catch(() => {});
      }

      return;
    }

    if (!isCount(id)) return;
    const pending = this.#pending.get(id);

    if (!pending) return;
    const error = message["error"];
    const cause = error ? this.remoteError(error) : undefined;
    this.#pending.delete(id);

    if (pending.timer) clearTimeout(pending.timer);

    if (cause) pending.reject(cause);
    else pending.resolve(message["result"]);
  }
  protected remoteError(error: WireValue): AcpError {
    const text = isWireObject(error) ? error["message"] : undefined;

    if (!isWireObject(error) || !isText(text)) throw new AcpError("Invalid JSON-RPC error");
    const code = error["code"];

    const data = error["data"];
    const supported = code === -32022 && isWireObject(data) ? data["supported"] : undefined;

    return new AcpError(
      this.#redact(text),
      isCount(code) ? code : undefined,
      isList(supported) ? supported.filter(isCount) : undefined,
    );
  }
  protected notify(method: string, params: WireObject): Promise<void> {
    return this.#send({ method, params });
  }

  protected abstract onClose(error: Error): void;
  protected abstract onRequest(
    id: string | number,
    method: string,
    params: WireValue | undefined,
  ): Promise<WireValue | undefined>;
  protected abstract onNotification(method: string, params: WireValue | undefined): void;
}

type OutgoingMessage =
  | { readonly id?: number; readonly method: string; readonly params: WireObject }
  | { readonly id: WireValue; readonly result: WireValue | undefined }
  | { readonly id: WireValue; readonly error: { readonly code: number; readonly message: string } };
