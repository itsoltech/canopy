import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { DeviceArtifactCommand } from "@canopy/contracts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { removeArtifactDirectory } from "./cleanup.ts";
import { ArtifactCache } from "./cache.ts";
import type { ArtifactReader, ArtifactWriter } from "./frames.ts";
import { refused } from "./manifest.ts";

export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const IDLE_MS = 10 * 60_000;

type Role = "export" | "input" | "capture" | "publish";

export type NativeScope = Pick<DeviceArtifactCommand, "leaseId" | "callId" | "threadId" | "projectId">;

type Scope = NativeScope & Pick<DeviceArtifactCommand, "turnId">;

export const cacheScope = (s: Scope) => (s.projectId ? "project/" + s.projectId : "thread/" + s.threadId);

export const sameCall = (a: NativeScope, b: NativeScope) =>
  a.threadId === b.threadId && a.leaseId === b.leaseId && a.callId === b.callId && a.projectId === b.projectId;

const sameLease = (a: NativeScope, b: NativeScope) =>
  a.threadId === b.threadId && a.leaseId === b.leaseId && a.projectId === b.projectId;

export class ArtifactSession {
  readonly controller = new AbortController();
  readonly closed = Promise.withResolvers<void>();
  timer?: ReturnType<typeof setTimeout>;
  busy = 0;
  retired = false;
  used = false;
  completed = false;
  started = false;
  stopping = false;
  cached = false;
  sealing = false;
  format = "";
  nativePath = "";
  writer?: ArtifactWriter;
  reader?: ArtifactReader;
  cleanupLease?: () => void;

  constructor(
    public token: string,
    public scope: Scope,
    readonly role: Role,
    readonly dir: string,
    readonly space: string,
  ) {}
}

function binding(command: DeviceArtifactCommand): Scope {
  const { projectId, threadId, turnId, leaseId, callId } = command;

  if (
    ![threadId, turnId, leaseId, callId, command.token].every((id) => UUID.test(id)) ||
    (projectId && !UUID.test(projectId))
  )
    throw refused();

  return { projectId, threadId, turnId, leaseId, callId };
}

export function assigned(ctx: HostContext, scope: Scope) {
  const state = ctx.state;
  const cwd = state.cwds.get(scope.threadId);

  if (
    !cwd ||
    state.closedThreads.has(scope.threadId) ||
    state.unloadingThreads.has(scope.threadId) ||
    state.rewindingThreads.has(scope.threadId) ||
    !state.running.has(scope.threadId + "/" + scope.turnId)
  )
    throw refused("The thread's Device call is no longer active.");

  return state.imageExports.assignedRoots(scope.threadId, cwd, join(state.files.root, scope.threadId));
}

export class DeviceArtifacts {
  readonly #retiring = new Set<ArtifactSession>();
  readonly sessions = new Map<string, ArtifactSession>();
  readonly cache: ArtifactCache;
  readonly root: string;
  stopped = false;

  constructor(
    readonly ctx: HostContext,
    readonly link: GatewayLink,
    base: string,
  ) {
    this.root = mkdtempSync(join(base, "link-"));
    this.cache = new ArtifactCache(this.root);
  }

  touch(s: ArtifactSession) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      void this.release(s).catch(() => {});
    }, IDLE_MS).unref();
  }

  check(s: ArtifactSession) {
    if (this.stopped || this.ctx.state.link !== this.link || this.sessions.get(s.token) !== s) throw refused();
    s.controller.signal.throwIfAborted();

    if (s.role === "publish" || s.role === "export") assigned(this.ctx, s.scope);
    else if (!this.ctx.remoteDevices.artifactLease(this.link, s.scope))
      throw refused("The Device reservation expired.");
  }

  start(command: DeviceArtifactCommand, role: Role) {
    const scope = binding(command);

    if (this.sessions.has(command.token) || this.sessions.size + this.#retiring.size >= 8 || this.stopped)
      throw refused();
    let lease: AbortSignal | undefined;

    if (role === "publish" || role === "export") assigned(this.ctx, scope);
    else {
      lease = this.ctx.remoteDevices.artifactLease(this.link, scope);

      if (!lease || lease.aborted) throw refused("The Device reservation expired.");
    }

    const dir = mkdtempSync(join(this.root, "stage-"));
    const space = join(dir, command.token);
    mkdirSync(space, { mode: 0o700 });
    const s = new ArtifactSession(command.token, scope, role, dir, space);
    this.sessions.set(s.token, s);

    if (lease) {
      const abort = () => {
        void this.release(s).catch(() => {});
      };

      lease.addEventListener("abort", abort, { once: true });
      s.cleanupLease = () => lease.removeEventListener("abort", abort);
    }

    this.touch(s);

    return s;
  }

  find(command: DeviceArtifactCommand) {
    binding(command);
    const s = this.sessions.get(command.token);

    if (s && (!sameCall(s.scope, command) || s.scope.turnId !== command.turnId)) throw refused();

    return s;
  }

  recording(scope: NativeScope) {
    return [...this.sessions.values()].find(
      (s) => s.role === "capture" && s.format === "mp4" && sameLease(s.scope, scope),
    );
  }

  claim(command: DeviceArtifactCommand) {
    const scope = binding(command);
    const s = this.recording(scope);

    if (!s || !s.started || s.stopping || s.busy || this.sessions.has(command.token))
      throw refused("No recording is available on this Device reservation.");
    this.check(s);
    this.sessions.delete(s.token);
    s.token = command.token;
    s.scope = scope;
    s.stopping = true;
    s.used = false;
    s.completed = false;
    this.sessions.set(s.token, s);
    this.touch(s);

    return s;
  }

  async work<T>(s: ArtifactSession, run: () => T | Promise<T>) {
    s.busy++;

    try {
      this.check(s);
      this.touch(s);
      const result = await run();
      this.check(s);

      return result;
    } catch (error) {
      void this.release(s).catch(() => {});
      throw error;
    } finally {
      s.busy--;
      this.#clean(s);
    }
  }

  release(s: ArtifactSession) {
    if (!s.retired) {
      s.retired = true;
      this.#retiring.add(s);
      this.sessions.delete(s.token);
      s.controller.abort();
      clearTimeout(s.timer);
      s.cleanupLease?.();
      this.#clean(s);
    }

    return s.closed.promise;
  }

  #clean(s: ArtifactSession) {
    if (s.retired && !s.busy) {
      try {
        removeArtifactDirectory(s.dir);
        this.#retiring.delete(s);
        s.closed.resolve();
      } catch {
        s.closed.reject(refused("The worker could not remove the private Device files."));
      }
    }
  }

  async close() {
    this.stopped = true;
    await Promise.allSettled([...this.sessions.values(), ...this.#retiring].map((s) => this.release(s)));
    this.cache.clear();
    removeArtifactDirectory(this.root);
  }
}

const bases = new WeakMap<HostContext, string>();
const stores = new WeakMap<HostContext, DeviceArtifacts>();

export function existingStore(ctx: HostContext, link: GatewayLink) {
  const store = stores.get(ctx);

  return store?.link === link && !store.stopped && ctx.state.link === link ? store : undefined;
}

export function artifactStore(ctx: HostContext, link: GatewayLink) {
  if (link !== ctx.state.link || ctx.state.closing) throw refused();
  const existing = existingStore(ctx, link);

  if (existing) return existing;
  const previous = stores.get(ctx);

  if (previous) void previous.close().catch(() => {});
  const base = recoveredBase(ctx);
  mkdirSync(base, { mode: 0o700, recursive: true });

  const store = new DeviceArtifacts(ctx, link, base);
  stores.set(ctx, store);

  return store;
}

/** Crash recovery runs when the worker starts, even if no device is used on its next link. */
function recoveredBase(ctx: HostContext) {
  const existing = bases.get(ctx);

  if (existing) return existing;
  const base = join(realpathSync(ctx.state.options.dataDir), "device-artifacts");
  removeArtifactDirectory(base);
  bases.set(ctx, base);

  return base;
}

export function recoverDeviceArtifacts(ctx: HostContext) {
  try {
    recoveredBase(ctx);
  } catch {
    // A stale private folder can disable Device transfers independently of the rest of WorkerLink.
    ctx.ops.log("Could not clean previous Device transfers. The worker will retry on the next file operation.");
  }
}

export async function detachDeviceArtifacts(ctx: HostContext, link: GatewayLink) {
  const store = stores.get(ctx);

  if (store?.link !== link) return;
  stores.delete(ctx);
  await store.close();
}
