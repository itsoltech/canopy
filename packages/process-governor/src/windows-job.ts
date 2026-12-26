import { dlopen, ptr } from "bun:ffi";

/** The message holds only constant text and a numeric code, so it can be shown and logged. */
export class WindowsJobError extends Error {
  constructor(step: string, code: number) {
    super(`${step} failed with Windows error ${code}`);
  }
}

export interface WindowsJob {
  /** Add a running process. Processes it creates afterwards are born in the job and cannot leave it. */
  assign(pid: number): void;
  /** End every process in the job, including ones whose parent has already exited. */
  terminate(): void;
  /** Before the first command, pin the shell and its optional system console host. */
  watchShell(pid: number): () => boolean;
  /** The most committed bytes the job's processes have held together, or undefined when unreadable. */
  peakMemoryBytes(): number | undefined;
  /** Release the job. Windows ends whatever still runs in it, as it does when this process dies. */
  close(): void;
}

// JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows: a 64-byte basic limit block with LimitFlags
// at 16, 48 bytes of I/O counters, then four SIZE_T values of which JobMemoryLimit is the second.
const limitClass = 9;
const limitSize = 144;
const limitFlagsOffset = 16;
const jobMemoryLimitOffset = 120;
const peakJobMemoryOffset = 136;

// The memory limit counts committed bytes of all processes together. Breakaway is left off, so a
// process cannot start children outside the job. No UI limits: those would forbid nesting the job
// inside one that already contains the worker.
const JOB_MEMORY = 0x0200;
const KILL_ON_JOB_CLOSE = 0x2000;

const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SYNCHRONIZE = 0x00100000;
const WAIT_TIMEOUT = 258;

function openKernel() {
  return dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "u64" },
    SetInformationJobObject: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" },
    QueryInformationJobObject: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" },
    AssignProcessToJobObject: { args: ["u64", "u64"], returns: "i32" },
    TerminateJobObject: { args: ["u64", "u32"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    IsProcessInJob: { args: ["u64", "u64", "ptr"], returns: "i32" },
    QueryFullProcessImageNameW: { args: ["u64", "u32", "ptr", "ptr"], returns: "i32" },
    GetSystemDirectoryW: { args: ["ptr", "u32"], returns: "u32" },
    WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
    CloseHandle: { args: ["u64"], returns: "i32" },
    GetLastError: { args: [], returns: "u32" },
  });
}

let kernel: ReturnType<typeof openKernel> | undefined;

type Kernel = ReturnType<typeof openKernel>["symbols"];

function systemConsoleHost(symbols: Kernel, handle: bigint) {
  const capacity = 512;
  const buffer = Buffer.alloc(capacity * 2);
  const length = symbols.GetSystemDirectoryW(ptr(buffer), capacity);

  if (!length || length >= capacity) return false;
  const host = buffer.toString("utf16le", 0, length * 2) + "\\conhost.exe";
  const size = Buffer.alloc(4);
  size.writeUInt32LE(capacity);

  return (
    !!symbols.QueryFullProcessImageNameW(handle, 0, ptr(buffer), ptr(size)) &&
    buffer.toString("utf16le", 0, size.readUInt32LE() * 2).toLowerCase() === host.toLowerCase()
  );
}

function pinShell(symbols: Kernel, job: bigint, shell: number, handles: bigint[]) {
  // JobObjectBasicProcessIdList (3) has two DWORD counts followed by pointer-sized PIDs.
  const list = Buffer.alloc(8 + 2 * 8);

  if (!symbols.QueryInformationJobObject(job, 3, ptr(list), list.length, null)) return false;
  const count = list.readUInt32LE(0);

  if (!count || count > 2 || list.readUInt32LE(4) !== count) return false;
  let found = false;

  for (let index = 0; index < count; index++) {
    const pid = Number(list.readBigUInt64LE(8 + index * 8));
    const handle = symbols.OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);

    if (!handle) return false;
    handles.push(handle);
    const member = new Int32Array(1);

    if (!symbols.IsProcessInJob(handle, job, ptr(member)) || !member[0]) return false;

    if (pid === shell) found = true;
    else if (!systemConsoleHost(symbols, handle)) return false;
  }

  return found;
}

/**
 * An unnamed job that only this process holds: the handle is not inheritable, so the job closes when
 * the caller closes it or dies. Throws WindowsJobError when Windows refuses a step.
 */
export function createWindowsJob(memoryBytes: number): WindowsJob {
  // SIZE_T must be 8 bytes for the offsets above.
  if (process.platform !== "win32" || (process.arch !== "x64" && process.arch !== "arm64"))
    throw new WindowsJobError("Job support check", 0);

  const limit = Math.floor(memoryBytes);

  if (!Number.isSafeInteger(limit) || limit <= 0) throw new WindowsJobError("Job memory limit check", 0);

  const limits = Buffer.alloc(limitSize);
  limits.writeUInt32LE(JOB_MEMORY | KILL_ON_JOB_CLOSE, limitFlagsOffset);
  limits.writeBigUInt64LE(BigInt(limit), jobMemoryLimitOffset);

  const { symbols } = (kernel ??= openKernel());
  const job = symbols.CreateJobObjectW(null, null);

  if (!job) throw new WindowsJobError("CreateJobObject", symbols.GetLastError());

  if (!symbols.SetInformationJobObject(job, limitClass, ptr(limits), limitSize)) {
    const code = symbols.GetLastError();
    symbols.CloseHandle(job);

    throw new WindowsJobError("SetInformationJobObject", code);
  }

  let open = true;
  const pinned: bigint[] = [];

  return {
    assign(pid) {
      if (!open) throw new WindowsJobError("AssignProcessToJobObject", 0);
      const target = symbols.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);

      if (!target) throw new WindowsJobError("OpenProcess", symbols.GetLastError());

      try {
        if (!symbols.AssignProcessToJobObject(job, target))
          throw new WindowsJobError("AssignProcessToJobObject", symbols.GetLastError());
      } finally {
        symbols.CloseHandle(target);
      }
    },
    terminate() {
      if (open) symbols.TerminateJobObject(job, 1);
    },
    watchShell(pid) {
      if (!open || pinned.length || !pinShell(symbols, job, pid, pinned))
        throw new WindowsJobError("Verify shell processes", 0);

      // Check the count first, then the original handles. A new process cannot substitute for a host that exited.
      // JobObjectBasicAccountingInformation (1) stores ActiveProcesses at byte 40.
      const accounting = Buffer.alloc(48);

      return () =>
        open &&
        !!symbols.QueryInformationJobObject(job, 1, ptr(accounting), accounting.length, null) &&
        accounting.readUInt32LE(40) === pinned.length &&
        pinned.every((handle) => symbols.WaitForSingleObject(handle, 0) === WAIT_TIMEOUT);
    },
    peakMemoryBytes() {
      const usage = Buffer.alloc(limitSize);

      if (!open || !symbols.QueryInformationJobObject(job, limitClass, ptr(usage), limitSize, null)) return undefined;

      return Number(usage.readBigUInt64LE(peakJobMemoryOffset));
    },
    close() {
      if (!open) return;
      open = false;

      for (const handle of pinned) symbols.CloseHandle(handle);
      symbols.CloseHandle(job);
    },
  };
}
