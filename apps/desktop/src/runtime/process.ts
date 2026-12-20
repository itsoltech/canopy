import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import type { Logs } from "./log.ts";
import { watchWindowsExit } from "./windows-exit.ts";

const RESTART_LIMIT = 8;
const GATEWAY_STABLE_MS = 30_000;
const PROCESS_STABLE_MS = 60_000;

export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(
  check: () => Promise<boolean>,
  timeout = 60_000,
  alive: () => boolean = () => true,
  failure: () => Error | undefined = () => undefined,
) {
  const end = Date.now() + timeout;

  while (Date.now() < end && alive()) {
    const error = failure();

    if (error) throw error;

    if (await check().catch(() => false)) return;
    await delay(150);
  }

  const error = failure();

  if (error) throw error;
  throw new Error("Service did not become ready; see the desktop logs");
}

export interface ProcessSpec {
  name: string;
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  restart?: boolean | "continuous";
  stopSignal?: NodeJS.Signals;
  stop?: () => Promise<void>;
}

/** Tracks only owned process groups; never uses process-name matching. */
export class Supervisor {
  private stopping = false;
  private readonly quiesced = new Set<string>();
  private children = new Map<string, { child: ChildProcess; closed: Promise<void>; spec: ProcessSpec }>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  constructor(
    private readonly logs: Logs,
    private readonly changed: (name: string, running: boolean, failed?: boolean) => void = () => {},
  ) {}
  get pids() {
    return [...this.children.values()].flatMap(({ child }) => (child.pid ? [child.pid] : []));
  }
  alive(name: string) {
    return this.children.has(name) && !this.stopping;
  }
  quiesce(name: string) {
    this.quiesced.add(name);
    const entry = this.children.get(name);

    return entry?.closed.then(() => entry.child.exitCode);
  }
  resume(name: string) {
    this.quiesced.delete(name);
  }
  send(name: string, message: string) {
    const child = this.children.get(name)?.child;

    if (!child?.stdin?.writable) throw new Error("Desktop worker is unavailable");
    child.stdin.write(message + "\n");

    return child.pid;
  }
  start(spec: ProcessSpec, attempts = 0) {
    if (this.stopping) throw new Error("Supervisor is stopping");

    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    this.children.set(spec.name, { child, closed, spec });
    child.stdout?.on("data", this.logs.stream(spec.name));
    child.stderr?.on("data", this.logs.stream(spec.name));
    child.once("error", (error) => this.logs.write(spec.name, error.message));
    const started = performance.now();
    const windowsExit = watchWindowsExit(child.pid);
    let exited = started;
    child.once("spawn", () => this.changed(spec.name, true));
    child.once("exit", () => {
      exited = performance.now();

      if (!this.stopping) this.signal(child, "SIGKILL");
    });
    child.once("close", (code, signal) => {
      // Provider grandchildren can outlive a crashed worker; clean up its process group as well.
      this.signal(child, "SIGKILL");
      const windowsStatus = windowsExit?.();
      this.children.delete(spec.name);
      this.changed(spec.name, false);

      if (!this.stopping && !this.quiesced.has(spec.name) && spec.restart && (windowsStatus ?? code) !== 78) {
        const uptime = Math.round(exited - started);
        const continuous = spec.restart === "continuous";
        const stable = uptime >= (continuous ? GATEWAY_STABLE_MS : PROCESS_STABLE_MS);
        const count = stable ? 0 : attempts + 1;
        const native = windowsStatus === undefined ? "" : `, Windows status 0x${windowsStatus.toString(16)}`;
        const status = `Process exited (${code ?? signal ?? "unknown"}, PID ${child.pid ?? "unknown"}, uptime ${uptime}ms${native})`;

        if (!continuous && count > RESTART_LIMIT) {
          this.logs.write(spec.name, status);
          this.logs.write(spec.name, "Restart budget exhausted; reopen desktop settings to retry");
          this.changed(spec.name, false, true);

          return;
        }

        const wait = Math.min(30_000, 500 * 2 ** count);
        this.logs.write(spec.name, `${status}; restarting in ${wait}ms`);

        const timer = setTimeout(() => {
          this.timers.delete(timer);

          if (!this.stopping && !this.quiesced.has(spec.name)) this.start(spec, Math.min(count, RESTART_LIMIT));
        }, wait);

        this.timers.add(timer);
      } else if (!this.stopping && !this.quiesced.has(spec.name) && spec.restart) this.changed(spec.name, false, true);
    });

    return { child, closed };
  }
  private signal(child: ChildProcess, signal: NodeJS.Signals) {
    if (!child.pid) return;

    try {
      if (process.platform === "win32") {
        if (signal === "SIGTERM") child.stdin?.end();
        else spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } else process.kill(-child.pid, signal);
    } catch {
      /* Already reaped. */
    }
  }
  killOwned() {
    for (const { child } of this.children.values()) this.signal(child, "SIGKILL");
  }
  restart(name: string, graceful = false) {
    const entry = this.children.get(name);

    if (!entry || this.stopping || this.quiesced.has(name)) return;
    this.signal(entry.child, graceful ? "SIGTERM" : "SIGKILL");

    if (graceful) {
      const timer = setTimeout(() => {
        this.timers.delete(timer);

        if (this.children.get(name) === entry) this.signal(entry.child, "SIGKILL");
      }, 10_000);

      this.timers.add(timer);
      entry.child.once("close", () => {
        clearTimeout(timer);
        this.timers.delete(timer);
      });
    }
  }
  async stopProcess(name: string, message?: string) {
    this.quiesced.add(name);
    const entry = this.children.get(name);

    if (!entry) return;
    const { child, closed, spec } = entry;
    const timeout = setTimeout(() => this.signal(child, "SIGKILL"), 10_000);

    try {
      if (message && child.stdin?.writable) {
        // The worker can close its pipe between the writable check and the write.
        child.stdin.once("error", () => {
          if (child.exitCode === null && child.signalCode === null) this.signal(child, "SIGTERM");
        });
        // EOF also requests ordinary shutdown if the sidecar is still starting and misses the message.
        child.stdin.end(message + "\n");
      } else if (spec.stop) await spec.stop().catch(() => this.signal(child, "SIGTERM"));
      else this.signal(child, spec.stopSignal ?? "SIGTERM");
      await closed;
    } finally {
      clearTimeout(timeout);
    }
  }
  async stop(messages?: Readonly<Record<string, string>>) {
    this.stopping = true;

    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();

    for (const name of [...this.children.keys()].reverse()) await this.stopProcess(name, messages?.[name]);

    this.children.clear();
  }
  async run(spec: ProcessSpec) {
    const { child, closed } = this.start(spec);
    await closed;

    if (child.exitCode !== 0) throw new Error(`${spec.name} failed; see the desktop logs`);
  }
}
