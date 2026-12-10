import { dlopen, ptr } from "bun:ffi";
import { constants } from "node:os";
import type { ProcessInfo, ProcessMonitor, WorkloadSignal } from "./process-monitor.ts";

const allPids = 1; // PROC_ALL_PIDS
const bsdInfoWithUniqueId = 18; // PROC_PIDT_BSDINFOWITHUNIQID

// XNU's proc_bsdinfowithuniqid combines the 136-byte proc_bsdinfo and 56-byte proc_uniqidentifierinfo.
const infoSize = 192;
const zombie = 5; // SZOMB

export function macProcessMonitor(): ProcessMonitor {
  // The audit-token API was introduced in macOS 14.2. dlsym failure leaves the scope
  // unavailable on older releases, where kill(pid) would race with PID reuse.
  const { symbols } = dlopen("/usr/lib/libproc.dylib", {
    proc_listpids: { args: ["u32", "u32", "ptr", "i32"], returns: "i32" },
    proc_pidinfo: { args: ["i32", "i32", "u64", "ptr", "i32"], returns: "i32" },
    proc_signal_with_audittoken: { args: ["ptr", "i32"], returns: "i32" },
  });

  const info = Buffer.alloc(infoSize);

  const read = (pid: number): ProcessInfo | undefined => {
    const received = symbols.proc_pidinfo(pid, bsdInfoWithUniqueId, 0n, ptr(info), infoSize);

    if (received !== infoSize || info.readUInt32LE(4) === zombie) return;

    return {
      pid,
      parent: info.readUInt32LE(16),
      group: info.readUInt32LE(100),
      birth: info.readBigUInt64LE(152),
      parentBirth: info.readBigUInt64LE(160),
      version: info.readUInt32LE(168),
    };
  };

  return {
    read,
    pids() {
      let size = symbols.proc_listpids(allPids, 0, null, 0);

      if (size <= 0) throw new Error("Could not read the process list.");

      while (true) {
        const pids = new Int32Array((size * 2) / Int32Array.BYTES_PER_ELEMENT);
        size = symbols.proc_listpids(allPids, 0, ptr(pids), pids.byteLength);

        if (size <= 0) throw new Error("Could not read the process list.");

        if (size < pids.byteLength) return [...pids.subarray(0, size / Int32Array.BYTES_PER_ELEMENT)];
      }
    },
    pin(info) {
      let closed = false;

      const current = () => {
        if (closed) return undefined;
        const fresh = read(info.pid);

        return fresh?.birth === info.birth ? fresh : undefined;
      };

      if (!current()) return;

      return {
        current,
        signal(signal: WorkloadSignal) {
          const token = new Uint32Array(8);

          for (let attempt = 0; attempt < 2; attempt++) {
            const fresh = current();

            if (fresh?.version === undefined) return;
            // XNU validates both PID and version under the kernel's process reference.
            token[5] = fresh.pid;
            token[7] = fresh.version;
            const errno = symbols.proc_signal_with_audittoken(ptr(token), constants.signals[signal]);

            if (errno === 0) return;

            // An exec may change pidversion within the same process lifetime.
            if (errno !== constants.errno.ESRCH) break;
          }

          if (current()) throw new Error("Could not signal an owned process.");
        },
        close() {
          closed = true;
        },
      };
    },
  };
}
