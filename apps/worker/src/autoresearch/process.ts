import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { totalmem } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { createWindowsJob, terminateProcessTree } from "@canopy/process-governor";
import { isWithin } from "../git/worktrees.ts";
import { startWindowsTransport } from "../runtime/windows-shell-job.ts";

export function privateEnvironment(home: string, workspace: string): NodeJS.ProcessEnv {
  const path = process.env["PATH"] ?? process.env["Path"] ?? "";

  return {
    PATH: path
      .split(delimiter)
      .filter((dir) => isAbsolute(dir) && !isWithin(workspace, dir))
      .join(delimiter),
    SystemRoot: process.env["SystemRoot"] ?? process.env["SYSTEMROOT"],
    HOME: home,
    USERPROFILE: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
  };
}

export function executable(name: string, env: NodeJS.ProcessEnv, workspace: string) {
  const file = process.platform === "win32" ? name + ".exe" : name;
  const path = Bun.which(file, { PATH: env["PATH"] ?? "" });

  // An otherwise trusted PATH entry can still point back into the checkout via a symbolic link.
  if (!path || !isAbsolute(path) || isWithin(realpathSync(workspace), realpathSync(path)))
    throw new Error("Missing executable outside the project.");

  return path;
}

export function evaluatorCommand(request: ResearchEvaluation, tree: string, env: NodeJS.ProcessEnv, home: string) {
  const { evaluator, evaluatorArgs, containerImage } = request;
  const runtime = evaluator.endsWith(".py") ? "python3" : evaluator.endsWith(".js") ? "node" : "bun";
  const program = containerImage ? runtime : executable(runtime, env, request.workspace);

  if (request.preflight) return [program, "--version"];
  const path = containerImage ? "/project/" + evaluator : join(tree, evaluator);

  if (runtime === "python3") return [program, "-E", "-s", "-B", "--", path, ...evaluatorArgs];

  if (runtime === "node") return [program, "--", path, ...evaluatorArgs];
  const config = containerImage ? "/dev/null" : join(home, "bunfig.toml");

  return [program, "--no-install", "--no-env-file", "--config=" + config, path, ...evaluatorArgs];
}

// Start the interpreter only after the launcher belongs to our job, including all future descendants.
function windowsProcess(command: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const job = createWindowsJob(totalmem() / 4);

  try {
    const child = startWindowsTransport();
    child.stdout.resume();
    child.stderr.resume();

    try {
      if (!child.pid) throw new Error("Missing launcher.");
      job.assign(child.pid);
      child.stdin.end(JSON.stringify({ command, cwd, env }) + "\n");
    } catch (error) {
      child.kill();
      throw error;
    }

    child.once("exit", () => job.terminate());

    return { child, stop: () => job.terminate(), release: () => job.close() };
  } catch (error) {
    job.close();
    throw error;
  }
}

function posixProcess(command: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(command[0]!, command.slice(1), { cwd, env, detached: true, stdio: "ignore" });
  let stopped: Promise<boolean> | undefined;

  const stop = () => {
    if (child.pid) stopped ??= terminateProcessTree(child.pid);
  };

  return {
    child,
    stop,
    async release() {
      stop();

      if (stopped && !(await stopped)) throw new Error("Could not stop evaluator processes.");
    },
  };
}

export async function runEvaluator(command: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  signal.throwIfAborted();
  const run = process.platform === "win32" ? windowsProcess(command, cwd, env) : posixProcess(command, cwd, env);
  signal.addEventListener("abort", run.stop, { once: true });

  try {
    const code = await new Promise<number | null>((done) => {
      run.child.once("error", () => done(null));
      run.child.once("close", done);
    });

    signal.throwIfAborted();

    if (code !== 0) throw new Error("The evaluator failed.");
  } finally {
    signal.removeEventListener("abort", run.stop);
    await run.release();
  }
}
