import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir, totalmem } from "node:os";
import { isAbsolute, join } from "node:path";
import { createWindowsJob, WindowsJobError, type WindowsJob } from "@canopy/process-governor";
import program from "./windows-shell-launcher.js.txt" with { type: "text" };
import transport from "./windows-transport-launcher.js.txt" with { type: "text" };

/** Two owner commands can run at once (the utility budget), so together they stay within half of RAM. */
const SHELL_MEMORY_SHARE = 0.25;

export class WindowsShellSetupError extends Error {
  constructor() {
    super("Command could not start under its Windows memory limit. Send a new message to retry.");
  }
}

export interface WindowsShellLaunch {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export interface WindowsShellOptions {
  /** The Bun runtime that hosts the launcher: this worker's own executable unless a test names another. */
  launcher?: string;
}

export interface WindowsShell {
  /** The launcher. Its stdout, stderr and exit code are those of cmd.exe. */
  child: ChildProcessWithoutNullStreams;
  /** End the command and everything it started, including processes that outlived cmd.exe. */
  terminate(): void;
  /** True when the output is the launcher's own report that cmd.exe never ran. */
  shellMissing(output: string): boolean;
  /** Call after the launcher has closed. */
  release(): Promise<void>;
}

function systemShell(): string {
  const root = process.env["SystemRoot"] || process.env["SYSTEMROOT"] || "C:\\Windows";
  const configured = process.env["COMSPEC"];

  // Never a relative name: that would be searched in the command's working directory first.
  return configured && isAbsolute(configured) ? configured : join(root, "System32", "cmd.exe");
}

// Windows can keep a directory busy for a moment after the process that used it has exited.
const discard = (directory: string) =>
  rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});

function startLauncher(directory: string, failure: string, launcher: string, script = program) {
  // Bun starts without a workspace's .env or bunfig.toml.
  const config = join(directory, "bunfig.toml");
  writeFileSync(config, "", { flag: "wx" });

  const child = spawn(launcher, ["--no-env-file", `--config=${config}`, "-e", script, failure], {
    cwd: directory,
    // The command's own environment travels in the gate, so this switch never reaches cmd.exe.
    env: { SystemRoot: process.env["SystemRoot"] || process.env["SYSTEMROOT"], BUN_BE_BUN: "1" },
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });

  // A launcher that is already gone reports through its exit; neither event may crash the worker.
  child.on("error", () => {});
  child.stdin.on("error", () => {});

  return child;
}

/** The parent sends a single JSON line with the transport argv only after assigning the job. */
export function startWindowsTransport() {
  const directory = mkdtempSync(join(tmpdir(), "canopy-transport-"));

  try {
    const child = startLauncher(directory, "", process.execPath, transport);
    child.once("close", () => void discard(directory));

    return child;
  } catch (error) {
    void discard(directory);
    throw error;
  }
}

/**
 * Runs `cmd.exe /d /s /c "<command>"` inside a job that only this worker holds. The launcher is put
 * into the job before it learns the command, so cmd.exe and everything it starts are born there.
 * Throws WindowsShellSetupError when the job cannot be set up; the command has not run then.
 */
export function startWindowsShell(launch: WindowsShellLaunch, options: WindowsShellOptions = {}): WindowsShell {
  const failure = randomUUID();
  let job: WindowsJob | undefined;
  let directory: string | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;

  try {
    // cmd.exe strips the outer quotes and reads the rest as it was typed.
    const gate = JSON.stringify({
      file: systemShell(),
      args: ["/d", "/s", "/c", `"${launch.command}"`],
      cwd: launch.cwd,
      env: launch.env,
    });

    job = createWindowsJob(totalmem() * SHELL_MEMORY_SHARE);
    directory = mkdtempSync(join(tmpdir(), "canopy-shell-"));
    child = startLauncher(directory, failure, options.launcher ?? process.execPath);

    if (!child.pid) throw new WindowsJobError("Launcher start", 0);
    // The spawn still holds the process, so this PID cannot belong to anything else yet.
    job.assign(child.pid);
    child.stdin.end(gate);
  } catch (cause) {
    // Without the gate the launcher exits at end of input and runs nothing.
    child?.stdin.destroy();
    child?.kill();
    job?.close();

    if (directory) {
      const home = directory;

      if (child?.pid) child.once("close", () => void discard(home));
      else void discard(home);
    }

    const detail = cause instanceof WindowsJobError ? cause.message : "launcher setup failed";
    console.warn(`An owner shell command did not start: ${detail}.`);

    throw new WindowsShellSetupError();
  }

  const owned = job;
  const home = directory;
  // A process that outlived cmd.exe can hold the output pipes open; ending it lets the launcher close.
  child.once("exit", () => owned.terminate());

  return {
    child,
    terminate: () => owned.terminate(),
    shellMissing: (output) => output.trim() === failure,
    async release() {
      owned.close();
      await discard(home);
    },
  };
}
