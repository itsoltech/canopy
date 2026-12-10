import { createHash } from "node:crypto";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ErrorCode, McpError, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { listMcpTools, withMcp } from "../bots/mcp.ts";
import { McpFailure } from "../bots/mcp-errors.ts";
import type { McpConnection, ToolSpec } from "../bots/types.ts";

export type ModuleToolResult = Awaited<ReturnType<Client["callTool"]>>;

export type ModuleToolArguments = NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>;

/** Everything that decides whether two reads may share one live connector session. */
export interface ModuleReadIdentity {
  readonly owner: string;
  readonly accountId: string;
  readonly revision: string;
  /** The authorization scope of the reads, for example the owner issue list or project pull requests. */
  readonly scope: string;
}

/** One provider response exceeded the per-call byte bound. Report it as response_too_large. */
export class ModuleReadTooLarge extends Error {
  constructor() {
    super("Connector response is too large");
  }
}

/** The live catalogue no longer offers this read-only tool. */
export class ModuleReadToolMissing extends Error {
  constructor() {
    super("Connector read tool is unavailable");
  }
}

/**
 * The collection run that may share one session and catalogue, normally the abort signal of a list request.
 * Reads of another run never reuse its catalogue.
 */
export type ModuleReadRun = AbortSignal;

/**
 * Runs after the call permit and before the dispatch with the current catalogue descriptor. It checks grants,
 * revision and arguments live and throws to stop the call; its errors reach the caller unchanged.
 */
export type ModuleReadAdmit = (tool: ToolSpec) => Promise<void>;

export interface ModuleReadLease {
  /** Validated read-only descriptors of the live catalogue. Rediscovered after a change notice or schema error. */
  tools: (signal: AbortSignal) => Promise<ReadonlyMap<string, ToolSpec>>;
  /** One provider call, dispatched only after `admit` passes. Callers audit it and redact its result. */
  call: (
    name: string,
    args: ModuleToolArguments,
    signal: AbortSignal,
    admit: ModuleReadAdmit,
  ) => Promise<ModuleToolResult>;
  /** Memoizes a derived identity string, such as the viewer login, for the rest of this session. */
  memo: (key: string, load: () => Promise<string>) => Promise<string>;
}

export interface ModuleReadLimits {
  maxSessions: number;
  idleMs: number;
  maxAgeMs: number;
  connectMs: number;
  /** Concurrent tool calls per session. */
  concurrency: number;
}

const defaults: ModuleReadLimits = {
  maxSessions: 64,
  idleMs: 1_000,
  maxAgeMs: 30_000,
  connectMs: 15_000,
  concurrency: 2,
};

const CALL_BYTES = 1_000_000;

function raced<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);

  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

function unref(timer: ReturnType<typeof setTimeout>) {
  timer.unref?.();

  return timer;
}

class Permits {
  #free: number;
  readonly #waiting: (() => void)[] = [];

  constructor(count: number) {
    this.#free = Math.max(1, count);
  }

  get free() {
    return this.#free;
  }

  async take(signal: AbortSignal): Promise<() => void> {
    if (this.#free > 0) {
      this.#free--;

      return this.#release();
    }

    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();

      const grant = () => {
        signal.removeEventListener("abort", cancel);
        resolve();
      };

      const cancel = () => {
        const index = this.#waiting.indexOf(grant);

        if (index >= 0) this.#waiting.splice(index, 1);
        reject(signal.reason);
      };

      this.#waiting.push(grant);
      signal.addEventListener("abort", cancel, { once: true });
    });

    return this.#release();
  }

  #release() {
    let done = false;

    return () => {
      if (done) return;
      done = true;
      const next = this.#waiting.shift();

      if (next) next();
      else this.#free++;
    };
  }
}

const unknownTool = /\bunknown tool\b|\btool\b.{0,64}\bnot found\b/i;

class ReadSession {
  readonly #life = new AbortController();
  readonly #permits: Permits;
  readonly #memo = new Map<string, Promise<string>>();
  readonly opened: Promise<Client>;
  readonly done: Promise<void>;
  readonly started: number;
  #classify: ((cause: unknown) => McpFailure) | undefined;
  #catalogue: Promise<ReadonlyMap<string, ToolSpec>> | undefined;
  #tooLarge = false;
  #idle: ReturnType<typeof setTimeout> | undefined;
  refs = 0;
  retired = false;

  constructor(
    readonly key: string,
    readonly base: string,
    readonly identity: ModuleReadIdentity,
    readonly server: McpConnection,
    limits: ModuleReadLimits,
    now: number,
    onClose: () => void,
  ) {
    this.started = now;
    this.#permits = new Permits(limits.concurrency);
    const { signal } = this.#life;
    let open!: (client: Client) => void;
    let fail!: (cause: unknown) => void;

    this.opened = new Promise<Client>((resolve, reject) => {
      open = resolve;
      fail = reject;
    });
    this.opened.catch(() => undefined);
    const connectTimer = unref(setTimeout(() => this.close(), limits.connectMs));
    const ended = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

    this.done = withMcp(
      server,
      signal,
      async (client, classify) => {
        clearTimeout(connectTimer);
        this.#classify = classify;
        client.onclose = () => this.close();
        client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
          this.#catalogue = undefined;
          this.#memo.clear();
        });
        open(client);
        await ended;
      },
      "tools/call",
      () => {
        this.#tooLarge = true;
        this.close();
      },
    )
      .catch(fail)
      .finally(() => {
        clearTimeout(connectTimer);
        fail(new McpFailure("network", "initialize"));
        this.close();
        onClose();
      });
  }

  get closed() {
    return this.#life.signal.aborted;
  }

  close() {
    this.cancelIdle();
    this.#life.abort();
  }

  idle(ms: number, close: () => void) {
    this.cancelIdle();
    this.#idle = unref(setTimeout(close, ms));
  }

  cancelIdle() {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = undefined;
  }

  tools(signal: AbortSignal) {
    if (!this.#catalogue) {
      const pending = this.#discover();
      this.#catalogue = pending;
      pending.catch(() => {
        if (this.#catalogue === pending) this.#catalogue = undefined;
      });
    }

    return raced(this.#catalogue, signal);
  }

  async #discover(): Promise<ReadonlyMap<string, ToolSpec>> {
    const client = await this.opened;

    const tools = await listMcpTools(client, this.server, this.#life.signal).catch((cause) => {
      throw this.#classify?.(cause) ?? cause;
    });

    return new Map(
      tools.flatMap((tool) => (tool.readOnly && !tool.dangerous && tool.remoteName ? [[tool.remoteName, tool]] : [])),
    );
  }

  async call(
    name: string,
    args: ModuleToolArguments,
    signal: AbortSignal,
    admit: ModuleReadAdmit,
  ): Promise<ModuleToolResult> {
    const client = await raced(this.opened, signal);
    const release = await this.#permits.take(signal);

    try {
      // A change notice can arrive while the call waits for a permit; the current catalogue decides.
      const tool = await this.#tool(name, signal);
      // Grants, revision and arguments are checked live after the permit, right before the dispatch.
      await admit(tool);

      return await this.#dispatch(client, name, args, signal);
    } finally {
      release();
    }
  }

  async #tool(name: string, signal: AbortSignal) {
    try {
      const tool = (await this.tools(signal)).get(name);

      if (!tool) throw new ModuleReadToolMissing();

      return tool;
    } catch (cause) {
      throw this.#failure(cause, signal);
    }
  }

  async #dispatch(client: Client, name: string, args: ModuleToolArguments, signal: AbortSignal) {
    try {
      signal.throwIfAborted();

      if (this.closed) throw new McpFailure("network", "tools/call");
      const result = await client.callTool({ name, arguments: args }, undefined, { signal });
      const json = JSON.stringify(result);

      if (Buffer.byteLength(json) > CALL_BYTES) throw new ModuleReadTooLarge();

      if (result.isError && unknownTool.test(json)) this.#catalogue = undefined;

      return result;
    } catch (cause) {
      throw this.#failure(cause, signal);
    }
  }

  memo(key: string, load: () => Promise<string>) {
    const known = this.#memo.get(key);

    if (known) return known;
    const pending = load();
    this.#memo.set(key, pending);
    pending.catch(() => this.#memo.delete(key));

    return pending;
  }

  #failure(cause: unknown, signal: AbortSignal) {
    if (cause instanceof ModuleReadToolMissing) return cause;

    if (cause instanceof ModuleReadTooLarge || this.#tooLarge) return new ModuleReadTooLarge();

    if (cause instanceof McpError && [ErrorCode.MethodNotFound, ErrorCode.InvalidParams].includes(cause.code))
      this.#catalogue = undefined;

    if (signal.aborted) return new McpFailure("timeout", "tools/call");

    return this.#classify?.(cause) ?? new McpFailure("protocol", "tools/call", 0, "invalid_response");
  }
}

function transportKey(server: McpConnection) {
  const headers = Object.entries(server.headers).sort(([a], [b]) => (a < b ? -1 : Number(a > b)));

  // A digest only distinguishes rotated credentials; no header value is retained in the key.
  return [server.id, server.url, server.transport, createHash("sha256").update(JSON.stringify(headers)).digest("hex")];
}

/**
 * Live read-only connector sessions scoped to one collection run (see `ModuleReadRun`).
 * Sessions hold no result data. Live sessions, idle time and age are bounded; a read waits for admission.
 */
export class ModuleReadSessions {
  readonly #sessions = new Map<string, ReadSession>();
  readonly #pending = new Set<ReadSession>();
  readonly #runs = new WeakMap<ModuleReadRun, number>();
  readonly #limits: ModuleReadLimits;
  /** Admission for live sessions, held from opening until the session has closed. */
  readonly #live: Permits;
  #nextRun = 0;
  #disposed = false;

  constructor(
    limits: Partial<ModuleReadLimits> = {},
    readonly now = () => Date.now(),
  ) {
    this.#limits = { ...defaults, ...limits };
    this.#live = new Permits(this.#limits.maxSessions);
  }

  async use<A>(
    identity: ModuleReadIdentity,
    server: McpConnection,
    run: ModuleReadRun,
    signal: AbortSignal,
    task: (lease: ModuleReadLease) => Promise<A>,
  ): Promise<A> {
    signal.throwIfAborted();
    const session = await this.#acquire(identity, server, run, signal);

    try {
      await raced(session.opened, signal);

      return await task({
        tools: (active) => session.tools(active),
        call: (name, args, active, admit) => session.call(name, args, active, admit),
        memo: (key, load) => session.memo(key, load),
      });
    } finally {
      this.#release(session);
    }
  }

  /** Closes the sessions of a revoked or disconnected account. */
  invalidate(owner: string, accountId?: string) {
    for (const session of this.#pending)
      if (session.identity.owner === owner && (!accountId || session.identity.accountId === accountId))
        this.#retire(session);
  }

  async dispose() {
    this.#disposed = true;
    const sessions = [...this.#pending];

    for (const session of sessions) {
      this.#retire(session);
      session.close();
    }

    await Promise.allSettled(sessions.map((session) => session.done));
  }

  #runId(run: ModuleReadRun) {
    let id = this.#runs.get(run);

    if (id === undefined) {
      id = ++this.#nextRun;
      this.#runs.set(run, id);
    }

    return id;
  }

  #reusable(key: string) {
    const session = this.#sessions.get(key);

    if (session && !session.closed && !session.retired && this.now() - session.started <= this.#limits.maxAgeMs)
      return session;

    if (session) this.#retire(session);

    return undefined;
  }

  async #acquire(identity: ModuleReadIdentity, server: McpConnection, run: ModuleReadRun, signal: AbortSignal) {
    if (this.#disposed) throw new McpFailure("network", "initialize");
    const base = JSON.stringify([identity.owner, identity.accountId, identity.scope, this.#runId(run)]);
    const key = JSON.stringify([base, identity.revision, ...transportKey(server)]);

    // A changed revision or transport closes the run's older session instead of serving its catalogue.
    for (const session of this.#sessions.values())
      if (session.base === base && session.key !== key) this.#retire(session);
    let session = this.#reusable(key);

    if (!session) {
      if (this.#live.free === 0) this.#evictIdle();
      const admitted = await this.#live.take(signal);
      session = this.#reusable(key);

      if (session || this.#disposed) admitted();

      if (this.#disposed) throw new McpFailure("network", "initialize");

      if (!session) {
        const created = new ReadSession(key, base, identity, server, this.#limits, this.now(), () => {
          this.#forget(created);
          admitted();
        });

        this.#pending.add(created);
        this.#sessions.set(key, created);
        session = created;
      }
    }

    session.refs++;
    session.cancelIdle();

    return session;
  }

  #release(session: ReadSession) {
    session.refs--;

    if (session.refs > 0) return;

    if (session.retired || session.closed) session.close();
    else session.idle(this.#limits.idleMs, () => this.#retire(session));
  }

  #retire(session: ReadSession) {
    session.retired = true;

    if (this.#sessions.get(session.key) === session) this.#sessions.delete(session.key);

    if (session.refs === 0) session.close();
  }

  /** Idle sessions give up their admission when another session waits for one. */
  #evictIdle() {
    for (const session of this.#pending) if (session.refs === 0) this.#retire(session);
  }

  #forget(session: ReadSession) {
    this.#pending.delete(session);

    if (this.#sessions.get(session.key) === session) this.#sessions.delete(session.key);
  }
}

/** Gateway-wide pool. Idle sessions close on their own; services may call dispose() at shutdown. */
export const moduleReadSessions = new ModuleReadSessions();
