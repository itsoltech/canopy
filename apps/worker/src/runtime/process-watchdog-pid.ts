import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { Option, Schema } from "effect";

export type PidInspection =
  | { readonly status: "alive"; readonly identity: string }
  | { readonly status: "missing" }
  | { readonly status: "denied" };

const decodeErrorCode = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

function errorCodeOf(error: Error | undefined): string | undefined {
  const parsed = decodeErrorCode(error);

  return Option.isSome(parsed) ? parsed.value.code : undefined;
}

/** Read a stable process start-time token to detect PID reuse without signaling external processes. */
function processStartIdentity(pid: number): string | undefined {
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");

      if (closeParen < 0) return undefined;

      // Field 22 (1-based) in /proc/<pid>/stat is starttime; after ") " field 3 is index 0 -> index 19.
      const fields = stat
        .slice(closeParen + 2)
        .trim()
        .split(/\s+/);

      const startTime = fields[19];

      return startTime ? `linux:${pid}:${startTime}` : undefined;
    } catch {
      return undefined;
    }
  }

  if (process.platform === "darwin") {
    const out = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 2_000,
    });

    if (out.status !== 0) return undefined;

    const text = (out.stdout ?? "").trim();

    return text ? `darwin:${pid}:${text}` : undefined;
  }

  if (process.platform === "win32") {
    const out = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`,
      ],
      { encoding: "utf8", timeout: 3_000 },
    );

    if (out.status !== 0) return undefined;

    const text = (out.stdout ?? "").trim();

    return text ? `win32:${pid}:${text}` : undefined;
  }

  return `pid:${pid}`;
}

/**
 * Inspect whether an OS process is alive and observable by this worker.
 * Distinguishes EPERM (access denied) from ESRCH (process exited).
 */
export function inspectPid(pid: number): PidInspection {
  if (!Number.isInteger(pid) || pid <= 0) return { status: "missing" };

  try {
    process.kill(pid, 0);
  } catch (error) {
    if (errorCodeOf(error instanceof Error ? error : undefined) === "EPERM") return { status: "denied" };

    return { status: "missing" };
  }

  const identity = processStartIdentity(pid);

  if (!identity) {
    // Re-check liveness: if /proc or ps failed because the process just exited, report missing.
    try {
      process.kill(pid, 0);
    } catch (error) {
      return errorCodeOf(error instanceof Error ? error : undefined) === "EPERM"
        ? { status: "denied" }
        : { status: "missing" };
    }

    return { status: "alive", identity: `pid:${pid}` };
  }

  return { status: "alive", identity };
}
