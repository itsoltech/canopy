import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  applyLaunch,
  browserLaunch,
  LAUNCH_KEYS,
  type BrowserLaunch,
  type BrowserMode,
  type LaunchSample,
  type LaunchSnapshot,
} from "./browser-launch.ts";
import type { MacSessionReader } from "./mac-session.ts";
import type { AgentToolProbe } from "./probe.ts";

const CHANGED = "The browser session changed. Reopen Preview or start a new turn to reconnect.";

class SessionLaunch implements BrowserLaunch {
  #frozen: BrowserMode["mode"] | undefined;
  #decided: BrowserMode["mode"] | undefined;
  readonly #envs = new Set<WeakRef<NodeJS.ProcessEnv>>();
  readonly #snapshots = new WeakMap<NodeJS.ProcessEnv, LaunchSnapshot>();

  constructor(
    private readonly launches: BrowserLaunches,
    private readonly session: string,
    readonly requested: BrowserMode,
    private readonly locked: () => boolean,
  ) {}

  get executable() {
    return this.requested.executable;
  }

  get mode(): BrowserMode["mode"] {
    if (this.#frozen) return this.#frozen;

    // A descriptor or Preview resolved before the session was pinned follows that pin.
    const peer = this.#peer();

    if (peer) return peer.mode;

    if (this.#decided) return this.#decided;

    return this.requested.mode === "window" && (this.locked() || this.launches.marked(this.session))
      ? "headless"
      : this.requested.mode;
  }

  sample(): LaunchSample | undefined {
    const peer = this.#peer();

    if (peer) return peer.sample();

    if (this.requested.mode !== "window") return;
    const locked = this.locked();

    // A pinned window is checked only while locked: its Chrome may have closed, so a new one can start headless.
    if (this.#frozen === "window") return locked ? { locked, marked: false } : undefined;

    if (this.#frozen) return;
    const marked = this.launches.marked(this.session);

    return locked || marked ? { locked, marked } : undefined;
  }

  choose(sample: LaunchSample | undefined, running: boolean) {
    const peer = this.#peer();

    if (peer) {
      peer.choose(sample, running);

      if (!peer.#frozen) this.#decided = peer.#decided;

      return;
    }

    if (!sample || running) {
      // A running browser keeps its launch: headless only when this worker recorded a locked pin.
      if (!this.#frozen) this.#decided = sample?.marked ? "headless" : this.requested.mode;

      return;
    }

    // Chrome is gone, so nothing is discarded: the next launch follows the lock of this sample.
    if (this.#frozen) {
      this.#frozen = undefined;
      this.launches.release(this.session);
    }

    this.#decided = sample.locked ? "headless" : this.requested.mode;
  }

  configure(env: NodeJS.ProcessEnv) {
    const snapshot: LaunchSnapshot =
      this.#snapshots.get(env) ?? new Map(LAUNCH_KEYS.map((key) => [key, env[key]] as const));

    if (!this.#snapshots.has(env)) {
      this.#snapshots.set(env, snapshot);
      this.#envs.add(new WeakRef(env));
    }

    for (const [key, value] of snapshot) {
      if (value === undefined) Reflect.deleteProperty(env, key);
      else env[key] = value;
    }

    applyLaunch(env, { mode: this.mode, executable: this.executable });
  }

  refresh() {
    for (const ref of this.#envs) {
      const env = ref.deref();

      if (env) this.configure(env);
      else this.#envs.delete(ref);
    }
  }

  activate() {
    if (!this.session) return;
    const active = this.launches.pinned(this.session);

    if (active && active !== this) {
      if (!this.#compatible(active)) throw new Error(CHANGED);

      // Keep just one pinned descriptor. Existing Preview and MCP descriptors follow it.
      this.refresh();

      return;
    }

    if (active === this && this.#frozen) return;
    this.#freeze(this.mode);
    this.launches.pin(this.session, this);
  }

  release() {
    this.launches.release(this.session);
  }

  reset() {
    this.#frozen = undefined;
    this.#decided = undefined;
  }

  #compatible(other: SessionLaunch) {
    return other.requested.mode === this.requested.mode && other.executable === this.executable;
  }

  #peer() {
    const pinned = this.launches.pinned(this.session);

    return pinned && pinned !== this && !this.#frozen && this.#compatible(pinned) ? pinned : undefined;
  }

  #freeze(mode: BrowserMode["mode"]) {
    this.#decided = undefined;

    if (this.#frozen === mode) return;
    this.#frozen = mode;
    this.refresh();
  }
}

/**
 * A launch change discards open tabs. Pin only on active use, never while listing tools or waiting in Preview.
 * A window request that a locked Mac pinned headless is recorded in the worker's data directory, so a restarted
 * worker keeps using that Chrome instead of relaunching it with a window.
 */
export class BrowserLaunches {
  readonly #threads = new Map<string, SessionLaunch>();
  readonly #members = new Map<string, Set<WeakRef<SessionLaunch>>>();
  readonly #marks = new Map<string, boolean>();

  constructor(
    private readonly probe: () => AgentToolProbe,
    private readonly readSession?: MacSessionReader,
  ) {}

  resolve(session: string, executable?: string, showWindow?: boolean): BrowserLaunch {
    const current = this.#threads.get(session);

    if (current) return current;

    const probe = this.probe();
    const platform = probe.platform ?? process.platform;
    const requested = browserLaunch(probe.env ?? process.env, platform, executable, showWindow);
    // Only a Mac session lock changes the mode. Nobody can see or use a window on the lock screen.
    const read = platform === "darwin" ? this.readSession : undefined;
    const launch = new SessionLaunch(this, session, requested, () => read?.() === "locked");

    if (session && read && requested.mode === "window") {
      const members = this.#members.get(session) ?? new Set();

      for (const ref of members) if (!ref.deref()) members.delete(ref);
      members.add(new WeakRef(launch));
      this.#members.set(session, members);
    }

    return launch;
  }

  pinned(session: string): SessionLaunch | undefined {
    return this.#threads.get(session);
  }

  pin(session: string, launch: SessionLaunch) {
    this.#mark(session, launch.mode === "headless" && launch.requested.mode === "window");
    this.#threads.set(session, launch);
    this.#refresh(session);
  }

  release(session: string) {
    this.#threads.get(session)?.reset();
    this.#threads.delete(session);
    this.#mark(session, false);
    this.#refresh(session, true);
  }

  forget(session: string) {
    this.release(session);
    this.#members.delete(session);
    this.#marks.delete(session);
  }

  marked(session: string): boolean {
    if (!session || !this.readSession) return false;
    const known = this.#marks.get(session);

    if (known !== undefined) return known;
    const path = this.#markPath(session);
    const marked = Boolean(path && lstatSync(path, { throwIfNoEntry: false }));
    this.#marks.set(session, marked);

    return marked;
  }

  #mark(session: string, marked: boolean) {
    if (!session || this.marked(session) === marked) return;
    const path = this.#markPath(session);

    if (path && marked) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, "headless\n", { mode: 0o600, flag: "wx", flush: true });
    } else if (path) rmSync(path, { force: true });

    this.#marks.set(session, marked);
  }

  #markPath(session: string) {
    const dataDir = this.probe().dataDir;

    return dataDir && join(dataDir, "browser-launches", createHash("sha256").update(session).digest("hex"));
  }

  /** Bound environments of every descriptor and Preview of this session follow its pin. */
  #refresh(session: string, reset = false) {
    const members = this.#members.get(session);

    for (const ref of members ?? []) {
      const launch = ref.deref();

      if (launch) {
        if (reset) launch.reset();
        launch.refresh();
      } else members?.delete(ref);
    }
  }
}
