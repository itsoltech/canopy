import { dlopen, read } from "bun:ffi";
import { closeSync, readFileSync, readdirSync } from "node:fs";
import { constants } from "node:os";
import type { ProcessInfo, ProcessMonitor, WorkloadSignal } from "./process-monitor.ts";

// These syscall numbers are shared by the Linux x64 and arm64 binaries. Calling via libc
// also works on kernels with pidfds whose glibc predates the individual wrappers (2.36).
const pidfdOpen = 434;
const pidfdSend = 424;
const { ESRCH } = constants.errno;

function readProcess(pid: number): ProcessInfo | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");

    // comm is parenthesized and may itself contain spaces, closing parentheses or newlines.
    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/u);

    const [state, parent, , session] = fields;
    const started = fields[19];

    if (!parent || !session || !started || state === "Z" || state === "X") return;

    return { pid, parent: Number(parent), group: Number(session), birth: BigInt(started) };
  } catch {
    // A process may have exited or may be hidden by procfs permissions.
    return undefined;
  }
}

export function linuxProcessMonitor(): ProcessMonitor | undefined {
  if (process.arch !== "x64" && process.arch !== "arm64") return;

  const lib = dlopen("libc.so.6", {
    syscall: { args: ["i32", "i32", "i32", "ptr", "i32"], returns: "i32" },
    __errno_location: { args: [], returns: "ptr" },
  });

  const { syscall, __errno_location } = lib.symbols;

  const errno = () => {
    const address = __errno_location();

    return address === null ? 0 : read.i32(address);
  };

  const send = (fd: number, sig: number) => syscall(pidfdSend, fd, sig, null, 0);
  const own = syscall(pidfdOpen, process.pid, 0, null, 0);

  if (own < 0) {
    lib.close();

    return;
  }

  const available = send(own, 0) === 0;
  closeSync(own);

  if (!available) {
    lib.close();

    return;
  }

  return {
    read: readProcess,
    pids: () => readdirSync("/proc").map(Number).filter(Number.isInteger),
    pin(info) {
      let fd = syscall(pidfdOpen, info.pid, 0, null, 0);

      if (fd < 0) {
        if (errno() !== ESRCH) throw new Error("Could not open an owned process handle.");

        return;
      }

      const current = () => {
        if (fd < 0) return undefined;
        const fresh = readProcess(info.pid);

        // Check the handle after reading procfs. The numeric PID may now refer to another
        // process, but the descriptor cannot be redirected by a recycled PID.
        return fresh?.birth === info.birth && (send(fd, 0) === 0 || errno() !== ESRCH) ? fresh : undefined;
      };

      if (!current()) {
        closeSync(fd);

        return;
      }

      return {
        current,
        signal(signal: WorkloadSignal) {
          if (fd >= 0 && send(fd, constants.signals[signal]) < 0 && errno() !== ESRCH)
            throw new Error("Could not signal an owned process.");
        },
        close() {
          if (fd < 0) return;
          closeSync(fd);
          fd = -1;
        },
      };
    },
  };
}
