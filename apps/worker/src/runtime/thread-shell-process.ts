import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";

import { totalmem, userInfo } from "node:os";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import {
  createWindowsJob,
  governNodeSpawn,
  terminateProcessTree,
  startWorkload,
  type BackgroundProcessScopeSource,
  type WindowsJob,
} from "@canopy/process-governor";
import { outsideWorkspace, threadShellEnvironment } from "./thread-shell-environment.ts";
import { ShellOutput } from "./shell-process.ts";
import { CommandFrame, posixShell, powerShell } from "./thread-shell-protocol.ts";
import { startWindowsTransport } from "./windows-shell-job.ts";
import { withDeadline } from "../providers/deadline.ts";

interface CommandResult {
  output: string;
  exitCode: number;
  truncated: boolean;
  contextMismatch?: boolean;
  /** Reported by the shell for display, never an authorization boundary. */
  cwd?: string;
}

export interface ThreadShellProcess {
  readonly shell: string;
  readonly closed: Promise<void>;
  run(command: string, signal: AbortSignal, expectedCwd?: string, current?: () => boolean): Promise<CommandResult>;
  close(): Promise<void>;
}

interface Sandbox {
  readonly launcherCwd: string;
  readonly prefix: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

const windows = process.platform === "win32";
const ended = "The shell session ended. The command may have run.";

function posixExecutable(cwd: string) {
  const supported = (path: string) =>
    isAbsolute(path) && /^(?:ba|da|z|a)?sh[\d.]*$/.test(basename(path)) && outsideWorkspace(path, cwd);

  const configured = process.env["SHELL"];

  if (configured && supported(configured)) return configured;

  try {
    const account = userInfo().shell;

    if (account && supported(account)) return account;
  } catch {
    // A container's numeric uid can lack an account record.
  }

  return "/bin/sh";
}

function windowsExecutable(cwd: string) {
  // Never search the checkout for an executable.
  const path = process.env["PATH"] ?? process.env["Path"] ?? "";
  const programs = process.env["ProgramFiles"] || "C:\\Program Files";

  for (const dir of [...path.split(delimiter), join(programs, "PowerShell", "7")]) {
    const pwsh = join(dir, "pwsh.exe");

    if (outsideWorkspace(pwsh, cwd)) return pwsh;
  }

  const root = process.env["SystemRoot"] || process.env["SYSTEMROOT"] || "C:\\Windows";

  return join(isAbsolute(root) ? root : "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export function startThreadShell(cwd: string, sandbox?: Sandbox): ThreadShellProcess {
  const shell = windows ? windowsExecutable(cwd) : posixExecutable(cwd);
  const protocol = windows ? powerShell() : posixShell(shell, resolve(cwd), sandbox?.env["TMPDIR"]);
  const command = [...(sandbox?.prefix ?? []), shell, ...protocol.args];
  const env = { ...threadShellEnvironment(cwd), ...sandbox?.env };

  return startShellProcess({
    shell,
    protocol,
    command,
    env,
    cwd: sandbox?.launcherCwd ?? cwd,
    separateStderr: windows,
  });
}

interface ShellLaunch {
  readonly shell: string;
  readonly protocol: ReturnType<typeof posixShell> | ReturnType<typeof powerShell>;
  readonly command: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly separateStderr: boolean;
  readonly transport?: boolean;
}

async function stopPosix(pid: number, scope?: BackgroundProcessScopeSource) {
  // Snapshot descendants before killing the group. Always try both, even if discovery fails.
  const descendants = async () => {
    const members = scope?.();

    if (!members) return;

    try {
      await members.signal("SIGKILL");
      const deadline = performance.now() + 1_000;

      while (await members.running()) {
        if (performance.now() > deadline) throw new Error("Shell processes are still running.");
        await Bun.sleep(10);
      }
    } finally {
      members.close();
    }
  };

  const [, stopped] = await Promise.all([descendants(), terminateProcessTree(pid)]);

  if (!stopped) throw new Error("Could not stop the shell process group.");
}

function spawnShellChild(
  { command, env, cwd, transport }: ShellLaunch,
  onScope: (scope: BackgroundProcessScopeSource) => void,
): ChildProcessWithoutNullStreams {
  try {
    if (windows && transport) return governNodeSpawn("harness", startWindowsTransport);

    return governNodeSpawn("harness", () =>
      startWorkload(
        command,
        (argv) => spawn(argv[0]!, argv.slice(1), { cwd, env, detached: !windows, windowsHide: true }),
        "tree",
        onScope,
      ),
    );
  } catch {
    throw new Error("The shell could not start.");
  }
}

export function startShellProcess(launch: ShellLaunch): ThreadShellProcess {
  const { shell, protocol, command, env, cwd, separateStderr, transport } = launch;
  let scope: BackgroundProcessScopeSource | undefined;
  const child = spawnShellChild(launch, (capture) => (scope = capture));
  const closed = Promise.withResolvers<void>();
  const exited = Promise.withResolvers<void>();
  let job: WindowsJob | undefined;
  let shellIdle: (() => boolean) | undefined;
  let closing = false;
  let pending: ReturnType<typeof capture> | undefined;

  const close = () => {
    if (closing) return closed.promise;
    closing = true;

    let cleanup: Promise<void> | undefined;

    if (job) {
      job.terminate();
      job.close();
    } else if (!windows && child.pid) {
      cleanup = stopPosix(child.pid, scope);
    }

    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    void withDeadline(Promise.all([exited.promise, cleanup]), 2_000, () => {
      throw new Error("Could not confirm shell shutdown.");
    }).then(() => closed.resolve(), closed.reject);

    return closed.promise;
  };

  const stop = () => void close().catch(() => pending?.interrupt());
  child.on("error", stop);
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  child.stderr.on("error", stop);
  child.once("exit", stop);
  child.once("close", () => {
    stop();
    exited.resolve();
    pending?.interrupt();
  });

  // Always drain late background writes, even between commands.
  child.stdout.on("data", (chunk: Buffer) => pending?.stdout(chunk));
  child.stderr.on("data", (chunk: Buffer) => pending?.stderr(chunk));

  try {
    if (windows) {
      if (!child.pid) throw new Error(ended);
      job = createWindowsJob(totalmem() / 4);
      job.assign(child.pid);

      if (transport) child.stdin.write(JSON.stringify({ command, cwd, env }) + "\n");
    }

    child.stdin.write(protocol.init);
  } catch {
    // Assignment may have failed before the shell was in the job. No gate was sent.
    if (windows && child.pid) child.kill();
    stop();
    throw new Error("The shell could not start.");
  }

  const send = (command: string, cwd?: string) => {
    const request = capture(stop, separateStderr);
    pending = request;

    try {
      child.stdin.write(protocol.input(request.id, command, cwd));
    } catch {
      stop();
    }

    return request.result;
  };

  return {
    shell,
    closed: closed.promise,
    close,
    async run(command, signal, expectedCwd, current) {
      if (signal.aborted) await close();

      if (closing) throw new Error(ended);

      if (pending) throw new Error("The shell is busy.");

      if (command.includes("\0")) throw new Error("Shell commands cannot contain a NUL character.");
      signal.addEventListener("abort", stop, { once: true });

      try {
        if (job && !transport && !shellIdle) {
          // A worker without a console can acquire conhost during PowerShell startup.
          // Wait for both pipes before taking the snapshot, with no user command in flight.
          const ready = await send("[void]0", expectedCwd);

          if (ready.contextMismatch) return ready;

          if (closing || signal.aborted || ready.exitCode !== 0 || !child.pid || current?.() === false)
            throw new Error(ended);
          shellIdle = job.watchShell(child.pid);
        }

        const result = await send(command, expectedCwd);

        // Start-Process can leave work running without creating a PowerShell job.
        if (shellIdle && !shellIdle()) {
          await close();
          throw new Error(ended);
        }

        return result;
      } finally {
        signal.removeEventListener("abort", stop);
        pending = undefined;
      }
    },
  };
}

function capture(stop: () => void, separateStderr: boolean) {
  const result = Promise.withResolvers<CommandResult>();
  const id = randomUUID();
  const output = new ShellOutput();
  const stdout = new CommandFrame(id, output);
  const stderr = separateStderr ? new CommandFrame(id, output) : undefined;

  const receive = (pipe: CommandFrame, chunk: Buffer) => {
    if (pipe.trailer !== undefined) return;
    pipe.push(chunk);

    if (stdout.trailer === undefined || (stderr && stderr.trailer === undefined)) return;
    const split = stdout.trailer.indexOf("\n");
    const code = stdout.trailer.slice(0, split);

    const mismatch = code === "cwd-mismatch";

    if (split < 0 || (!mismatch && !/^-?\d{1,10}$/.test(code)) || !stdout.trailer.endsWith("\n")) return stop();
    // Drop exactly the final newline from pwd, including when a directory name ends in one.
    const cwd = stdout.trailer.slice(split + 1, -1);

    result.resolve({
      ...output.result(),
      exitCode: mismatch ? 1 : Number(code),
      ...(mismatch && { contextMismatch: true }),
      ...(cwd && { cwd }),
    });
  };

  return {
    id,
    result: result.promise,
    interrupt: () => result.reject(new Error(ended)),
    stdout: (data: Buffer) => receive(stdout, data),
    stderr: (data: Buffer) => stderr && receive(stderr, data),
  };
}
