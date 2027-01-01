import { spawn, type ChildProcess } from "node:child_process";
import { userInfo } from "node:os";
import type { Readable } from "node:stream";
import { create } from "@bufbuild/protobuf";
import { ShellResultSchema, type ShellResult } from "@canopy/contracts";
import { SHELL_INPUT_OUTPUT_BYTES, SHELL_INPUT_TIMEOUT_MS } from "@canopy/domain";
import { killProcessTree, processGovernor, startWorkload } from "@canopy/process-governor";
import { startWindowsShell, WindowsShellSetupError } from "./windows-shell-job.ts";

export const SHELL_STOPPED_REASON = "Command stopped. Send a new message to run it again.";
const shutdownReason = "Command interrupted by a worker shutdown. Send a new message to run it again.";

/** Bounded head and tail capture, without ever accumulating the omitted middle. */
export class ShellOutput {
  #head = Buffer.alloc(0);
  #tail = Buffer.alloc(0);
  #bytes = 0;
  append(chunk: Buffer): void {
    this.#bytes += chunk.length;
    const half = SHELL_INPUT_OUTPUT_BYTES / 2;
    const take = Math.min(half - this.#head.length, chunk.length);

    if (take > 0) this.#head = Buffer.concat([this.#head, chunk.subarray(0, take)]);
    const rest = chunk.subarray(take);
    this.#tail = Buffer.concat([this.#tail, rest.subarray(-half)]).subarray(-half);
  }
  result() {
    const omitted = this.#bytes - this.#head.length - this.#tail.length;

    // A UTF-8 character may span the head/tail boundary even when nothing was omitted.
    if (!omitted) return { output: Buffer.concat([this.#head, this.#tail]).toString(), truncated: false };

    return {
      output: this.#head.toString() + `\n[canopy: ${omitted} output bytes omitted]\n` + this.#tail.toString(),
      truncated: true,
    };
  }
}

/** Only the device environment, never profile credentials or the gateway's secrets. */
function shellEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^CANOPY_/i.test(name)));
}

export function runShellInput(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onSpawn: (pid: number) => void,
  timeoutMs = SHELL_INPUT_TIMEOUT_MS,
): Promise<ShellResult> {
  return processGovernor.run({ kind: "utility" }, () => captureShell(command, cwd, signal, onSpawn, timeoutMs));
}

const SHELL_MISSING_REASON = "The shell could not start. Check the working directory and shell, then retry.";

interface ShellProcess {
  child: ChildProcess & { stdout: Readable; stderr: Readable };
  /** End the command and what it started. */
  kill(): Promise<void>;
  /** After close: end what the command left behind and release what the launch holds. */
  release(): Promise<void>;
  /** True when the output is a launcher's report that no shell ran. */
  shellMissing(output: string): boolean;
}

function startShell(command: string, cwd: string): ShellProcess {
  if (process.platform === "win32") {
    const shell = startWindowsShell({ command, cwd, env: shellEnvironment() });

    return {
      child: shell.child,
      kill: async () => shell.terminate(),
      release: () => shell.release(),
      shellMissing: (output) => shell.shellMissing(output),
    };
  }

  const shell = process.env["SHELL"] || userInfo().shell || "/bin/sh";

  const child = startWorkload([shell, "-l", "-c", command], (argv) =>
    spawn(argv[0]!, argv.slice(1), {
      cwd,
      env: shellEnvironment(),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );

  const kill = () => (child.pid ? killProcessTree(child.pid) : Promise.resolve());

  return { child, kill, release: kill, shellMissing: () => false };
}

async function captureShell(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onSpawn: (pid: number) => void,
  timeoutMs: number,
): Promise<ShellResult> {
  const started = Date.now();
  const result = create(ShellResultSchema, { command, cwd, status: "completed" });

  if (signal.aborted)
    return create(ShellResultSchema, {
      ...result,
      status: "interrupted",
      reason: signal.reason === "worker_shutdown" ? shutdownReason : SHELL_STOPPED_REASON,
    });

  let run: ShellProcess;

  try {
    run = startShell(command, cwd);
  } catch (error) {
    if (!(error instanceof WindowsShellSetupError)) throw error;

    return create(ShellResultSchema, { ...result, status: "failed", reason: error.message });
  }

  const { child } = run;
  const output = new ShellOutput();
  let killing: Promise<void> | undefined;

  const cleanupFailed = () => {
    result.status = "failed";
    result.reason = "Command cleanup failed. Check the worker before retrying.";
  };

  const stop = (status: string, reason: string) => {
    if (killing) return;
    result.status = status;
    result.reason = reason;
    killing = run.kill().catch(cleanupFailed);
  };

  const abort = () => stop("interrupted", signal.reason === "worker_shutdown" ? shutdownReason : SHELL_STOPPED_REASON);

  const timer = setTimeout(() => stop("failed", "Command timed out. Shorten it, then send a new message."), timeoutMs);

  signal.addEventListener("abort", abort, { once: true });
  child.stdout.on("data", (chunk: Buffer) => output.append(chunk));
  child.stderr.on("data", (chunk: Buffer) => output.append(chunk));

  if (child.pid) {
    try {
      onSpawn(child.pid);
    } catch {
      stop("failed", "Command could not be recorded. Send a new message to retry.");
    }
  }

  child.once("error", () => {
    result.status = "failed";
    result.reason = SHELL_MISSING_REASON;
  });
  const code = await new Promise<number | null>((resolve) => child.once("close", resolve));
  clearTimeout(timer);
  signal.removeEventListener("abort", abort);

  // A command may leave descendants holding pipes. The deadline stays active until close.
  await run.release().catch(cleanupFailed);
  await killing;
  Object.assign(result, output.result(), { durationMs: BigInt(Date.now() - started) });

  if (run.shellMissing(result.output)) {
    result.output = "";

    if (result.status === "completed") {
      result.status = "failed";
      result.reason = SHELL_MISSING_REASON;
    }
  } else if (code !== null) result.exitCode = code;
  else if (result.status === "completed") {
    result.status = "failed";
    result.reason = "Command ended without an exit code. Send a new message to retry.";
  }

  return result;
}
