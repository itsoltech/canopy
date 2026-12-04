import { dlopen, ptr } from "bun:ffi";

export interface WorkerMemoryPressure {
  /** True while one more workload could exhaust system memory. Unknown readings never block. */
  blocked(): boolean;
}

/** System-wide values in bytes. */
export interface MemorySample {
  commitLimit: number;
  /** What remains before allocations fail for every process on the machine. */
  commitHeadroom: number;
  physicalTotal: number;
  /** Standby, free and zeroed pages: usable without paging anything out. */
  physicalAvailable: number;
}

/** Throws MemoryReadError when the reading cannot be trusted. */
export type MemorySource = () => MemorySample;

/** The message holds only constant text and numeric codes, so it can be logged. */
export class MemoryReadError extends Error {
  constructor(
    message: string,
    /** The call itself failed and can succeed later. Otherwise this machine cannot be read at all. */
    readonly transient = false,
  ) {
    super(message);
  }
}

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export const MEMORY_PRESSURE_POLICY = {
  /** A reading is reused for this long; admission checks cannot turn into a polling loop. */
  sampleMs: 1000,
  /** How long the last state outlives the last trusted reading before protection stands down. */
  staleMs: 30_000,
  /** Pressure ends once readings have held the release threshold this long, counted from the first one. */
  releaseHoldMs: 5000,
  /** Release needs this multiple of the reserve, so one finished workload does not reopen admission. */
  releaseFactor: 1.5,
  /** Windows has no OOM killer: at the commit limit, allocations fail in arbitrary processes. */
  commit: { fraction: 0.1, floor: GiB, ceiling: 4 * GiB },
  /** Below this the memory manager is trimming working sets and the machine is paging. */
  physical: { fraction: 0.05, floor: 512 * MiB, ceiling: 2 * GiB },
} as const;

interface Reserve {
  fraction: number;
  floor: number;
  ceiling: number;
}

/** Scales with the machine, but a small one never reserves more than a quarter of itself. */
function reserve(total: number, { fraction, floor, ceiling }: Reserve): number {
  return Math.min(Math.max(total * fraction, floor), ceiling, total / 4);
}

function reserves(sample: MemorySample) {
  return {
    commit: reserve(sample.commitLimit, MEMORY_PRESSURE_POLICY.commit),
    physical: reserve(sample.physicalTotal, MEMORY_PRESSURE_POLICY.physical),
  };
}

const mib = (bytes: number) => `${Math.floor(bytes / MiB)} MiB`;

const unreadable = (reason: string) =>
  `Windows memory readings are unavailable (${reason}). Memory pressure protection is off until they return.`;

function describe(sample: MemorySample): string {
  const { commit, physical } = reserves(sample);

  return (
    `commit headroom ${mib(sample.commitHeadroom)} of ${mib(sample.commitLimit)} (reserve ${mib(commit)}), ` +
    `physical available ${mib(sample.physicalAvailable)} of ${mib(sample.physicalTotal)} (reserve ${mib(physical)})`
  );
}

/**
 * Samples on demand, at most once per sampleMs, so an idle worker costs nothing. Pressure starts on
 * the first reading below a reserve. It ends on a reading at the release threshold that comes at
 * least releaseHoldMs after the first such reading, with none short of it in between.
 */
export function memoryPressure(
  read: MemorySource,
  log: (message: string) => void,
  options: {
    now?: () => number;
    /** The caller has already reported that the source cannot be read yet. */
    unavailable?: boolean;
  } = {},
): WorkerMemoryPressure {
  const { sampleMs, staleMs, releaseHoldMs, releaseFactor } = MEMORY_PRESSURE_POLICY;
  const now = options.now ?? (() => performance.now());
  let blocked = false;
  let unavailable = options.unavailable ?? false;
  let attemptedAt = -Infinity;
  // The caller has verified the source or reported it; otherwise a dead one is reported after staleMs.
  let trustedAt = now();
  let startedAt = 0;
  let healthyAt: number | undefined;

  const apply = (sample: MemorySample, at: number) => {
    const { commit, physical } = reserves(sample);

    if (!blocked) {
      if (sample.commitHeadroom >= commit && sample.physicalAvailable >= physical) return;
      blocked = true;
      startedAt = at;
      healthyAt = undefined;
      log(`Windows memory pressure started: ${describe(sample)}.`);

      return;
    }

    if (sample.commitHeadroom < commit * releaseFactor || sample.physicalAvailable < physical * releaseFactor) {
      healthyAt = undefined;

      return;
    }

    // The hold starts at the first healthy reading, however long ago the last short one was. A failed
    // read in between proves nothing either way, so it cannot restart the hold and keep work blocked.
    healthyAt ??= at;

    if (at - healthyAt < releaseHoldMs) return;
    blocked = false;
    log(`Windows memory pressure ended after ${Math.round((at - startedAt) / 1000)} s: ${describe(sample)}.`);
  };

  const fail = (reason: string, at: number) => {
    // One failed read says nothing about memory: keep the last state while it is still recent.
    if (unavailable || at - trustedAt < staleMs) return;
    unavailable = true;
    blocked = false;
    log(unreadable(reason));
  };

  const refresh = (at: number) => {
    let sample: MemorySample;

    try {
      sample = read();
    } catch (error) {
      fail(error instanceof MemoryReadError ? error.message : "read failed", at);

      return;
    }

    trustedAt = at;

    if (unavailable) {
      unavailable = false;
      log("Windows memory readings are available again. Memory pressure protection is on.");
    }

    apply(sample, at);
  };

  return {
    blocked() {
      const at = now();

      if (at - attemptedAt >= sampleMs) {
        attemptedAt = at;
        refresh(at);
      }

      return blocked;
    },
  };
}

// PERFORMANCE_INFORMATION on 64-bit Windows: DWORD cb, 4 bytes of padding, ten SIZE_T counters
// (all but PageSize are in pages), three DWORD counts and 4 bytes of tail padding.
const infoSize = 104;
const commitTotalOffset = 8;
const commitLimitOffset = 16;
const physicalTotalOffset = 32;
const physicalAvailableOffset = 40;
const pageSizeOffset = 80;

// 2^40 pages of 4 KiB is 4 PiB: more than Windows supports, and the byte counts stay exact.
const maxPages = 2 ** 40;

/** One system call per reading; no process is started. Throws MemoryReadError when unusable. */
export function windowsMemorySource(): MemorySource {
  if (process.platform !== "win32") throw new MemoryReadError("not Windows");

  // SIZE_T must be 8 bytes for the offsets above.
  if (process.arch !== "x64" && process.arch !== "arm64") throw new MemoryReadError("unsupported architecture");

  const { symbols } = dlopen("kernel32.dll", {
    // The kernel32 export of psapi's GetPerformanceInfo, present since Windows 7.
    K32GetPerformanceInfo: { args: ["ptr", "u32"], returns: "i32" },
    GetLastError: { args: [], returns: "u32" },
  });

  const info = Buffer.alloc(infoSize);
  const pages = (offset: number) => Number(info.readBigUInt64LE(offset));

  return () => {
    info.fill(0);
    info.writeUInt32LE(infoSize, 0);

    if (!symbols.K32GetPerformanceInfo(ptr(info), infoSize))
      throw new MemoryReadError(`GetPerformanceInfo error ${symbols.GetLastError()}`, true);

    const pageSize = pages(pageSizeOffset);
    const commitTotal = pages(commitTotalOffset);
    const commitLimit = pages(commitLimitOffset);
    const physicalTotal = pages(physicalTotalOffset);
    const physicalAvailable = pages(physicalAvailableOffset);

    // A shifted layout cannot produce a page size, a written-back size and ordered counters together.
    const plausible =
      info.readUInt32LE(0) === infoSize &&
      pageSize >= 4096 &&
      pageSize <= 65_536 &&
      Number.isInteger(Math.log2(pageSize)) &&
      commitTotal > 0 &&
      commitLimit > 0 &&
      commitLimit < maxPages &&
      physicalTotal > 0 &&
      physicalTotal < maxPages &&
      physicalAvailable <= physicalTotal;

    if (!plausible) throw new MemoryReadError("unexpected GetPerformanceInfo layout");

    return {
      commitLimit: commitLimit * pageSize,
      // The charge can briefly exceed the limit while Windows extends the page file.
      commitHeadroom: Math.max(0, commitLimit - commitTotal) * pageSize,
      physicalTotal: physicalTotal * pageSize,
      physicalAvailable: physicalAvailable * pageSize,
    };
  };
}

/**
 * Only Windows gets a source. A machine without the call or with another layout runs unprotected
 * and says so. A first call that merely fails is retried by later checks.
 */
export function createWindowsMemoryPressure(log: (message: string) => void): WorkerMemoryPressure | undefined {
  if (process.platform !== "win32") return undefined;

  let read: MemorySource;

  try {
    read = windowsMemorySource();
  } catch (error) {
    const reason = error instanceof MemoryReadError ? error.message : "kernel32 is unavailable";
    log(`Windows memory pressure protection is off (${reason}).`);

    return undefined;
  }

  try {
    const { commit, physical } = reserves(read());
    log(`Windows memory pressure protection is on (commit reserve ${mib(commit)}, physical reserve ${mib(physical)}).`);

    return memoryPressure(read, log);
  } catch (error) {
    const reason = error instanceof MemoryReadError ? error.message : "read failed";

    if (error instanceof MemoryReadError && error.transient) {
      log(unreadable(reason));

      return memoryPressure(read, log, { unavailable: true });
    }

    log(`Windows memory pressure protection is off (${reason}).`);

    return undefined;
  }
}
