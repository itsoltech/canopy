import { dlopen, read } from "bun:ffi";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { spawnSync } from "node:child_process";
import { getSystemErrorName } from "node:util";

function openLibc() {
  const flock = { args: ["i32", "i32"], returns: "i32" } as const;
  const errno = { args: [], returns: "ptr" } as const;

  if (process.platform === "darwin") {
    const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", { flock, __error: errno });

    return { flock: symbols.flock, errno: symbols.__error };
  }

  const { symbols } = dlopen("libc.so.6", { flock, __errno_location: errno });

  return { flock: symbols.flock, errno: symbols.__errno_location };
}

let libc: ReturnType<typeof openLibc> | undefined;

/** BSD flock uses the same int ABI and operation values on Darwin and Linux, on both release architectures. */
export function tryExclusiveLock(fd: number): boolean {
  const { flock, errno } = (libc ??= openLibc());
  const location = errno();

  if (!location) throw new Error("Cannot read errno for the update lock");
  const LOCK_EX = 2;
  const LOCK_NB = 4;

  if (flock(fd, LOCK_EX | LOCK_NB) === 0) return true;
  const code = read.i32(location);

  if (code === constants.errno.EWOULDBLOCK) return false;
  throw new Error(`Cannot lock the update directory: ${getSystemErrorName(-code)}`);
}

export const bootIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** Kernel boot session IDs survive wall-clock adjustments, suspend and PID reuse. */
export function hostBootId(): string {
  const id =
    process.platform === "linux"
      ? readFileSync("/proc/sys/kernel/random/boot_id", "utf8")
      : spawnSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8", timeout: 2_000 }).stdout;

  const normalized = id?.trim().toLowerCase();

  if (!normalized || !bootIdPattern.test(normalized)) throw new Error("Cannot identify the host boot session");

  return normalized;
}
