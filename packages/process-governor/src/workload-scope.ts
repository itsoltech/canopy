import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  processMonitor,
  type ProcessInfo,
  type ProcessMonitor,
  type ProcessTarget,
  type WorkloadSignal,
} from "./process-monitor.ts";

export interface BackgroundProcessScope {
  /** Signal owned descendants. The harness stays up to record their results. */
  signal(signal: WorkloadSignal): Promise<void>;
  running(): Promise<boolean>;
  /** Release process handles when the run finishes or is cancelled. */
  close(): void;
}

export type BackgroundProcessScopeSource = () => BackgroundProcessScope | undefined;

const cgroupMount = "/sys/fs/cgroup";

export function trackWorkloadProcess(pid: number | undefined, cgroup?: string) {
  if (!pid) return;
  const monitor = processMonitor();
  const info = monitor?.read(pid);

  if (!monitor || info?.parent !== process.pid) return;

  try {
    const root = monitor.pin(info);

    if (!root) return;

    return {
      capture: () => WorkloadScope.capture(monitor, pid, root, cgroup),
      close: () => root.close(),
    };
  } catch {
    // Lack of an authoritative OS scope does not prevent the harness from launching.
    return undefined;
  }
}

export class WorkloadScope implements BackgroundProcessScope {
  readonly #owned = new Map<number, ProcessTarget>();
  #closed = false;

  private constructor(
    readonly monitor: ProcessMonitor,
    readonly rootPid: number,
    readonly root: ProcessTarget,
    readonly cgroup?: string,
  ) {}

  static capture(monitor: ProcessMonitor, pid: number, root: ProcessTarget, cgroup?: string) {
    if (!root.current()) return undefined;
    const scope = new WorkloadScope(monitor, pid, root, cgroup);

    try {
      if (scope.#refresh()) return scope;
    } catch {
      // The provider can use its own cancellation if the OS scope cannot be read.
    }

    scope.close();

    return undefined;
  }

  async running(): Promise<boolean> {
    return this.#refresh();
  }

  async signal(signal: WorkloadSignal): Promise<void> {
    let failed = false;

    try {
      this.#refresh();
    } catch {
      // Already pinned processes can still be signalled if further discovery fails.
      failed = true;
    }

    for (const target of [...this.#owned.values()].reverse()) {
      try {
        target.signal(signal);
      } catch {
        failed = true;
      }
    }

    if (failed) throw new Error("Could not signal every owned process.");
  }

  close(): void {
    this.#closed = true;

    for (const target of this.#owned.values()) target.close();
    this.#owned.clear();
  }

  #refresh(): boolean {
    if (this.#closed) return false;

    for (const [pid, target] of this.#owned) {
      if (target.current()) continue;
      target.close();
      this.#owned.delete(pid);
    }

    if (this.cgroup) this.#collectCgroup(this.cgroup);
    else this.#collectDescendants();

    return this.#owned.size > 0;
  }

  #adopt(info: ProcessInfo, isOwned: (process: ProcessInfo) => boolean): ProcessTarget | undefined {
    const target = this.monitor.pin(info);
    const current = target?.current();

    if (target && current && isOwned(current)) {
      this.#owned.set(info.pid, target);

      return target;
    }

    target?.close();

    return undefined;
  }

  #candidate(pid: number): ProcessInfo | undefined {
    if (pid <= 1 || pid === this.rootPid || pid === process.pid || this.#owned.has(pid)) return undefined;

    return this.monitor.read(pid);
  }

  #collectCgroup(path: string): void {
    const relative = path.slice(cgroupMount.length);

    for (const pid of cgroupPids(path)) {
      const info = this.#candidate(pid);

      if (info) this.#adopt(info, () => inCgroup(pid, relative));
    }
  }

  #collectDescendants(): void {
    const roots = [this.root, ...this.#owned.values()];

    if (!roots.some((target) => target.current())) return;
    const children = new Map<number, ProcessInfo[]>();

    for (const pid of this.monitor.pids()) {
      const info = this.#candidate(pid);

      if (!info) continue;

      // An isolated group can retain processes that were reparented before the snapshot.
      if (info.group === this.rootPid) {
        const member = this.#adopt(
          info,
          (fresh) => fresh.group === this.rootPid && this.root.current()?.group === this.rootPid,
        );

        if (member) {
          roots.push(member);
          continue;
        }
      }

      const siblings = children.get(info.parent) ?? [];
      siblings.push(info);
      children.set(info.parent, siblings);
    }

    for (const parent of roots) {
      const pid = parent.current()?.pid;

      if (!pid) continue;

      for (const info of children.get(pid) ?? []) {
        if (this.#owned.has(info.pid)) continue;

        const child = this.#adopt(info, (fresh) => {
          const currentParent = parent.current();

          return (
            currentParent !== undefined &&
            fresh.parent === pid &&
            (fresh.parentBirth === undefined
              ? fresh.birth >= currentParent.birth
              : fresh.parentBirth === currentParent.birth)
          );
        });

        if (child) roots.push(child);
      }
    }
  }
}

function cgroupPids(path: string): number[] {
  try {
    const pids = readFileSync(join(path, "cgroup.procs"), "utf8").trim().split(/\s+/u).map(Number);

    for (const dir of readdirSync(path, { withFileTypes: true }))
      if (dir.isDirectory()) pids.push(...cgroupPids(join(path, dir.name)));

    return pids;
  } catch (error) {
    // Existing workload cleanup can remove the directory between enumeration and lookup.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

function inCgroup(pid: number, path: string): boolean {
  try {
    const group = /^0::(.*)$/mu.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1];

    return group === path || group?.startsWith(`${path}/`) === true;
  } catch {
    return false;
  }
}
