import { spawn } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute } from "node:path";
import { isNumber, type JsonValue } from "@canopy/domain/json";
import { processGovernor, terminateProcessTree } from "@canopy/process-governor";
import { isWithin } from "../git/worktrees.ts";
import { privateEnvironment, runEvaluator } from "./process.ts";
import { scenarioError } from "./scenario-config.ts";

function installedRunner() {
  const file = process.env["CANOPY_RESEARCH_RUNNER"];

  if (file && isAbsolute(file)) {
    try {
      const path = realpathSync(file);
      accessSync(path, constants.X_OK);

      if (statSync(path).isFile() && (process.platform !== "win32" || /\.exe$/i.test(path))) return path;
    } catch {
      // Report the same safe error for missing, inaccessible and non-executable files.
    }
  }

  throw scenarioError("Set CANOPY_RESEARCH_RUNNER to the absolute path of the installed runner on this worker.");
}

function runnerEnvironment(workspace: string): NodeJS.ProcessEnv {
  // The runner can use the owner's local CLI login. It does not get the worker or provider environment.
  const { PATH, SystemRoot } = privateEnvironment(homedir(), workspace);
  const temp = tmpdir();

  return {
    PATH,
    SystemRoot,
    HOME: homedir(),
    USERPROFILE: homedir(),
    TMPDIR: temp,
    TMP: temp,
    TEMP: temp,
    APPDATA: process.env["APPDATA"],
    LOCALAPPDATA: process.env["LOCALAPPDATA"],
  };
}

export interface Runner {
  executable: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export function runner(workspace: string, cwd: string): Runner {
  const executable = installedRunner();

  if (isWithin(workspace, executable)) throw scenarioError("Install the scenario runner outside the project.");

  return { executable, cwd, env: runnerEnvironment(workspace) };
}

// Only file-based runner commands can affect a process after a worker restart. Never send
// a terminating signal to a PID read from disk, even if a stale control file says it is live.
export function alive(pid: JsonValue | undefined) {
  if (!isNumber(pid) || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;

  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

export async function controlRunner(
  runner: Runner,
  action: "validate" | "pause" | "stop" | "enqueue",
  path: string,
  signal: AbortSignal,
  hypothesis?: string,
) {
  const command = [runner.executable, action, path];

  if (action === "enqueue" && hypothesis) command.push(hypothesis);

  try {
    await runEvaluator(command, runner.cwd, runner.env, signal);
  } catch {
    throw scenarioError(
      action === "validate"
        ? "The runner could not validate the scenario. Check the configuration and local dependencies on the worker."
        : "The runner did not confirm the command. Check the run on the worker.",
    );
  }
}

interface Child {
  pid?: number;
  done: Promise<boolean>;
  stop(): Promise<void>;
}

const active = new Map<string, Set<Child>>();
const closing = new Map<string, Promise<void>>();

function signalGroup(pid: number, signal: 0 | "SIGTERM") {
  try {
    process.kill(-pid, signal);

    return true;
  } catch {
    return false;
  }
}

async function interruptGroup(pid: number) {
  // An installed launcher can exit before the runner behind it. Signal the owned group so
  // the CLI still gets its safe-boundary interrupt, then its subprocess cleanup signal.
  for (const grace of [1000, 500]) {
    if (!signalGroup(pid, "SIGTERM")) return;
    const deadline = performance.now() + grace;

    while (performance.now() < deadline) {
      if (!signalGroup(pid, 0)) return;
      await Bun.sleep(20);
    }
  }

  await terminateProcessTree(pid);
}

function launch({ cwd, env }: Runner, command: string[]): Child {
  if (process.platform === "win32") {
    // Reuse the native launcher with a Windows job for the whole process tree.
    const abort = new AbortController();

    const done = runEvaluator(command, cwd, env, abort.signal).then(
      () => true,
      () => false,
    );

    return {
      done,
      async stop() {
        abort.abort();
        await done;
      },
    };
  }

  const child = spawn(command[0]!, command.slice(1), { cwd, env, detached: true, stdio: "ignore" });

  const done = new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });

  const pid = child.pid;

  if (!pid) throw scenarioError("The worker could not start the scenario runner.");

  let stopping: Promise<void> | undefined;

  const interrupt = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await Promise.all([interruptGroup(pid), done]);
  };

  return { pid, done, stop: () => (stopping ??= interrupt()) };
}

export function launchRunner(runner: Runner, action: "run" | "resume", path: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const release = processGovernor.reserve("harness");
  let child: Child;

  try {
    child = launch(runner, [runner.executable, action, path, "--no-ui"]);
  } catch (error) {
    release();
    throw error;
  }

  const children = active.get(runner.cwd) ?? new Set<Child>();
  active.set(runner.cwd, children);
  children.add(child);
  void child.done.then(() => {
    release();
    children.delete(child);

    if (!children.size) active.delete(runner.cwd);
  });

  return child;
}

export function ownsRunner(job: string) {
  return active.has(job);
}

export function waitForShutdown(job: string) {
  return closing.get(job);
}

function stopJob(job: string) {
  const pending = closing.get(job);

  if (pending) return pending;
  const children = [...(active.get(job) ?? [])];

  const done = Promise.all(children.map((child) => child.stop())).then(() => {
    closing.delete(job);
  });

  closing.set(job, done);

  return done;
}

export async function stopRunners(job?: string) {
  const jobs = job ? [job] : new Set([...active.keys(), ...closing.keys()]);
  await Promise.all(Array.from(jobs, stopJob));
}
