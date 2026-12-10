import { macProcessMonitor } from "./process-monitor-mac.ts";
import { linuxProcessMonitor } from "./process-monitor-linux.ts";

export type WorkloadSignal = "SIGTERM" | "SIGKILL";

export interface ProcessInfo {
  pid: number;
  parent: number;
  group: number;
  birth: bigint;
  parentBirth?: bigint;
  version?: number;
}

export interface ProcessTarget {
  current(): ProcessInfo | undefined;
  signal(signal: WorkloadSignal): void;
  close(): void;
}

export interface ProcessMonitor {
  read(pid: number): ProcessInfo | undefined;
  pids(): number[];
  pin(info: ProcessInfo): ProcessTarget | undefined;
}

let monitor: ProcessMonitor | undefined;
let loaded = false;

export function processMonitor(): ProcessMonitor | undefined {
  if (!loaded) {
    loaded = true;

    try {
      if (process.platform === "linux") monitor = linuxProcessMonitor();

      if (process.platform === "darwin") monitor = macProcessMonitor();
    } catch {
      // Older OS versions and restricted environments can lack an identity-bound signal API.
    }
  }

  return monitor;
}
