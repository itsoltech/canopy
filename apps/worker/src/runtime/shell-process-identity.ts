import { dlopen, ptr } from "bun:ffi";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const STILL_ACTIVE = 259;

// 100 ns intervals from the start of .NET ticks (year 1) to the start of FILETIME (year 1601).
const FILETIME_EPOCH_TICKS = 504_911_232_000_000_000n;

function openKernel() {
  return dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    GetProcessTimes: { args: ["u64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    GetExitCodeProcess: { args: ["u64", "ptr"], returns: "i32" },
    CloseHandle: { args: ["u64"], returns: "i32" },
  });
}

let kernel: ReturnType<typeof openKernel> | undefined;

/**
 * The creation time in the form earlier workers stored, the UTC ticks PowerShell reports as StartTime,
 * so their records still match. Read without starting a process: this runs on every owner command.
 */
function windowsProcessIdentity(pid: number): string {
  const { OpenProcess, GetProcessTimes, GetExitCodeProcess, CloseHandle } = (kernel ??= openKernel()).symbols;
  const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);

  if (!handle) return "";

  try {
    // An exited process stays openable while something holds a handle to it. It has no identity to match.
    const status = new Uint32Array(1);

    if (!GetExitCodeProcess(handle, ptr(status)) || status[0] !== STILL_ACTIVE) return "";

    // Creation, exit, kernel and user time: one FILETIME each.
    const times = new BigUint64Array(4);

    if (!GetProcessTimes(handle, ptr(times, 0), ptr(times, 8), ptr(times, 16), ptr(times, 24))) return "";

    return times[0] ? String(times[0] + FILETIME_EPOCH_TICKS) : "";
  } finally {
    CloseHandle(handle);
  }
}

/** A durable PID alone is insufficient: the OS may reuse it before the worker restarts. */
export function shellProcessIdentity(pid: number): string {
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const started = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];

      return started ? `${readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()}:${started}` : "";
    }

    if (process.platform === "win32") return windowsProcessIdentity(pid);

    const result = spawnSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8", timeout: 2_000 });

    return result.status === 0 ? result.stdout.trim() : "";
  } catch {
    return "";
  }
}
