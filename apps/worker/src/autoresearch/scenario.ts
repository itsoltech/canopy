import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { maxResearchRounds, validResearchPath, type ResearchRun } from "@canopy/domain/autoresearch";
import { isJsonArray, isJsonObject, parseJson, parseObject, type JsonObject } from "@canopy/domain/json";
import { defaultDataDir } from "@canopy/domain/worker-local-config";
import { ProcessBusyError } from "@canopy/process-governor";
import { z } from "zod";
import { CommandError, type CommandOutput } from "../runtime/host-types.ts";
import {
  configBytes,
  digestOf,
  privateScenario,
  readScenarioFile,
  scenarioError,
  scenarioInfo,
  scenarioSource,
} from "./scenario-config.ts";
import {
  alive,
  controlRunner,
  launchRunner,
  ownsRunner,
  runner,
  stopRunners,
  waitForShutdown,
  type Runner,
} from "./scenario-process.ts";
import { removePrivateJob } from "./scenario-removal.ts";
import { projectResults } from "./scenario-results.ts";

const command = z.strictObject({
  action: z.enum(["validate", "start", "poll", "pause", "resume", "stop", "enqueue"]),
  path: z
    .string()
    .refine(validResearchPath)
    .regex(/\.json$/i),
  digest: z.string().regex(/^(?:[a-f0-9]{64})?$/),
  after: z.int().min(-1).max(maxResearchRounds),
  hypothesis: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((s) => !s.includes("\0") && !s.startsWith("--"))
    .optional(),
});

type Request = z.infer<typeof command>;

const save = (path: string, value: string) => writeFileSync(path, value, { flag: "wx", mode: 0o600, flush: true });
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const mismatch = () => scenarioError("The local scenario files do not match this run. Check the run on the worker.");
const empty = (status: ResearchRun["status"]) => ({ status, trials: [], more: false });

function parseCommand({ scenarioJson, workspace, experimentId }: ResearchEvaluation) {
  const parsed = scenarioJson.length <= 8192 && command.safeParse(parseJson(scenarioJson));

  if (
    !parsed ||
    !parsed.success ||
    (parsed.data.action !== "validate" && !parsed.data.digest) ||
    (parsed.data.action === "enqueue") !== Boolean(parsed.data.hypothesis) ||
    !isAbsolute(workspace) ||
    workspace.split(/[\\/]/).includes("..") ||
    !entry(workspace)?.isDirectory() ||
    !z.guid().safeParse(experimentId).success
  )
    throw scenarioError("Check the scenario command and project-relative JSON path.");

  return parsed.data;
}

function jobRoot(dataDir: string) {
  const root = join(realpathSync(dataDir), "autoresearch");
  mkdirSync(root, { mode: 0o700, recursive: true });

  if (!entry(root)?.isDirectory()) throw mismatch();

  return root;
}

async function prepare(cli: Runner, workspace: string, request: Request, signal: AbortSignal) {
  const validating = request.action === "validate";
  const { path, digest } = request;
  const { config, info } = scenarioSource(workspace, path, validating ? "" : digest);

  // An exclusive claim survives ambiguous delivery and worker restarts. No code ever retries
  // "run" in an existing job, even if the worker crashed before the baseline was saved.
  const cwd = validating ? mkdtempSync(cli.cwd + "-validate-") : cli.cwd;

  try {
    const text = privateScenario(join(workspace, path), config, cwd);
    const file = join(cwd, "scenario.json");

    if (!validating) mkdirSync(cwd, { mode: 0o700 });
    mkdirSync(join(cwd, "runs"), { mode: 0o700 });
    save(file, text);

    if (!validating)
      save(join(cwd, "binding.json"), JSON.stringify({ workspace, path, digest, snapshot: digestOf(text) }));
    await controlRunner({ ...cli, cwd }, "validate", file, signal);

    if (readScenarioFile(cwd, file, configBytes * 2) !== text) throw mismatch();
    scenarioSource(workspace, path, info.digest);

    if (!validating) {
      const child = launchRunner(cli, "run", file, signal);

      try {
        if (child.pid) save(join(cwd, "baseline.pid"), String(child.pid));
      } catch (error) {
        await child.stop();
        throw error;
      }
    }

    return info;
  } finally {
    if (validating) rmSync(cwd, { recursive: true, force: true });
  }
}

function jobConfig(job: string, workspace: string, { path, digest }: Request) {
  if (!entry(job)?.isDirectory() || !entry(join(job, "runs"))?.isDirectory()) throw mismatch();
  const binding = parseObject(readScenarioFile(job, join(job, "binding.json")));
  const text = readScenarioFile(job, join(job, "scenario.json"), configBytes * 2);

  if (
    binding["workspace"] !== workspace ||
    binding["path"] !== path ||
    binding["digest"] !== digest ||
    binding["snapshot"] !== digestOf(text)
  )
    throw mismatch();

  return parseObject(text);
}

function control(job: string, dir: string) {
  const record = parseObject(readScenarioFile(job, join(dir, "control.json"), 64 * 1024));
  const desired = record["desiredState"];

  if (desired !== "running" && desired !== "paused" && desired !== "stopped") throw mismatch();

  return record;
}

function currentStatus(job: string, dir: string, state: JsonObject): ResearchRun["status"] {
  const status = state["status"];

  if (status === "completed" || status === "failed" || status === "stopped") return status;

  if (status !== "running" && status !== "paused" && status !== "interrupted") throw mismatch();
  const record = control(job, dir);

  const active = ownsRunner(job) || alive(record["ownerPid"]);

  // The CLI also writes "stopped" to control.json when an interrupt is resumable.
  // Keep the owner's terminal stop distinct, including across worker disconnects.
  if (entry(join(job, "stop-requested"))) return active ? "running" : "stopped";

  if (!active) return "paused";

  if (status === "interrupted") return record["desiredState"] === "running" ? "running" : "paused";

  if (status === "paused" && record["desiredState"] !== "paused") return "running";

  return status;
}

function checkpoint(job: string) {
  const root = join(job, "runs");
  const entries = readdirSync(root, { withFileTypes: true });
  const run = entries[0];

  if (!run) return;

  if (entries.length !== 1 || !run.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(run.name)) throw mismatch();
  const dir = join(root, run.name);
  const file = join(dir, "state.json");

  if (!entry(file)) return;
  const state = parseObject(readScenarioFile(job, file, 128 * 1024 ** 2));

  if (
    state["schemaVersion"] !== 6 ||
    state["runId"] !== run.name ||
    state["runDir"] !== dir ||
    state["configPath"] !== join(job, "scenario.json") ||
    !isJsonObject(state["baseline"]) ||
    !isJsonArray(state["experiments"])
  )
    throw mismatch();

  const pin = join(job, "checkpoint.json");
  const resolved = readScenarioFile(job, join(dir, "config.resolved.json"), configBytes * 2);
  const identity = JSON.stringify({ runId: run.name, digest: digestOf(resolved) });

  if (entry(pin)) {
    if (readScenarioFile(job, pin) !== identity) throw mismatch();
  } else {
    if (parseObject(resolved)["outputDir"] !== root) throw mismatch();
    save(pin, identity);
  }

  return { dir, state, status: currentStatus(job, dir, state) };
}

async function baseline(job: string, request: Request) {
  const pid = join(job, "baseline.pid");

  if (entry(join(job, "checkpoint.json"))) throw mismatch();

  if (request.action === "stop" && ownsRunner(job)) {
    await stopRunners(job);
    save(join(job, "stop-requested"), "");

    return empty("stopped");
  }

  if (!ownsRunner(job) && !(entry(pid) && alive(parseJson(readScenarioFile(job, pid))))) return empty("failed");

  if (request.action !== "poll" && request.action !== "start")
    throw scenarioError("Wait for the runner to save the baseline and try again.");

  return empty("running");
}

async function resume(cli: Runner, dir: string, signal: AbortSignal) {
  const child = launchRunner(cli, "resume", dir, signal);

  // A live paused runner consumes a control message and the new CLI exits. An interrupted
  // runner instead takes ownership in this process, leaving the same checkpoint in place.
  try {
    while (true) {
      signal.throwIfAborted();
      const record = control(cli.cwd, dir);

      if (record["desiredState"] === "running" && alive(record["ownerPid"])) return;
      const exited = await Promise.race([child.done, Bun.sleep(50)]);

      if (exited === false) throw scenarioError("The runner could not resume from this checkpoint.");

      if (exited) return;
    }
  } catch (error) {
    await child.stop();
    throw error;
  }
}

async function operate(cli: Runner, request: Request, config: JsonObject, metric: string, signal: AbortSignal) {
  const { action, after, hypothesis } = request;
  const job = cli.cwd;
  const stop = join(job, "stop-requested");
  let run: ReturnType<typeof checkpoint>;

  try {
    run = checkpoint(job);
  } catch (error) {
    // A corrupt or oversized checkpoint must not strand a live, potentially billable child.
    // Only the verified job's own process handle is safe here.
    if (action !== "stop" || !ownsRunner(job)) throw error;
    await stopRunners(job);

    if (!entry(stop)) save(stop, "");

    return empty("stopped");
  }

  if (!run && entry(stop)) return empty("stopped");

  if (!run) return baseline(job, request);
  const { dir, state } = run;
  let { status } = run;

  if (entry(stop)) {
    if (action === "resume" || action === "enqueue") throw scenarioError("The owner stopped this scenario.");
  } else if (status === "paused" || status === "running") {
    if (action === "resume" && status === "paused") {
      await resume(cli, dir, signal);
      status = "running";
    } else if (action === "pause" || action === "stop" || action === "enqueue") {
      const commands = entry(join(dir, "commands.jsonl"));

      if (commands && (!commands.isFile() || commands.nlink !== 1)) throw mismatch();
      await controlRunner(cli, action, dir, signal, hypothesis);

      if (action === "stop") {
        save(stop, "");
        status = currentStatus(job, dir, state);
      }
    }
  } else if (action === "enqueue" || action === "resume") {
    throw scenarioError("The scenario has already ended.");
  }

  return { status, ...projectResults(state, config, metric, status, after) };
}

async function dispatch(request: Request, workspace: string, job: string, signal: AbortSignal) {
  signal.throwIfAborted();

  if (entry(job + ".deleted")) throw scenarioError("This scenario was deleted. Start a new run.");
  // Stop can win a race with the first delivery after the gateway recorded its
  // launch intent. Claim the job ID so a delayed start cannot recreate a stopped run.
  const cancelled = join(job, "cancelled-before-start");

  if (request.action === "stop" && (!entry(job) || entry(cancelled))) {
    const { info } = scenarioSource(workspace, request.path, request.digest);
    const identity = JSON.stringify({ workspace, path: request.path, digest: request.digest });

    if (!entry(job)) {
      mkdirSync(job, { mode: 0o700 });
      save(cancelled, identity);
    } else if (!entry(job)?.isDirectory() || readScenarioFile(job, cancelled) !== identity) throw mismatch();

    return { ...info, ...empty("stopped") };
  }

  const cli = runner(workspace, job);

  if (request.action === "validate" || (request.action === "start" && !entry(job))) {
    const info = await prepare(cli, workspace, request, signal);

    return { ...info, ...empty("running") };
  }

  const config = jobConfig(job, workspace, request);
  const info = scenarioInfo(config, request.digest);

  return { ...info, ...(await operate(cli, request, config, info.metric, signal)) };
}

const pending = new Map<string, Promise<void>>();

async function withJob<T>(job: string, run: () => Promise<T>) {
  const previous = pending.get(job);
  const next = Promise.withResolvers<void>();
  pending.set(job, next.promise);

  try {
    await previous;
    await waitForShutdown(job);

    return await run();
  } finally {
    next.resolve();

    if (pending.get(job) === next.promise) pending.delete(job);
  }
}

export async function removeScenario(
  { workspace, experimentId }: ResearchEvaluation,
  dataDir: string,
  digest: string,
  signal: AbortSignal,
): Promise<void> {
  if (
    !z.guid().safeParse(experimentId).success ||
    experimentId !== experimentId.toLowerCase() ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    !isAbsolute(workspace) ||
    workspace.split(/[\\/]/).includes("..")
  )
    throw mismatch();
  const job = join(jobRoot(dataDir), experimentId);
  const location = entry(workspace) ? realpathSync(workspace) : workspace;
  await withJob(job, () => removePrivateJob(job, location, digest, signal));
}

export async function executeScenario(
  request: ResearchEvaluation,
  signal: AbortSignal,
  dataDir = defaultDataDir(Bun.env, process.platform),
): Promise<CommandOutput> {
  try {
    signal.throwIfAborted();
    const operation = parseCommand(request);
    const workspace = realpathSync(request.workspace);
    const job = join(jobRoot(dataDir), request.experimentId);
    const result = await withJob(job, () => dispatch(operation, workspace, job, signal));

    return { researchEvaluation: { scenarioJson: JSON.stringify(result) } };
  } catch (error) {
    if (error instanceof CommandError || error instanceof ProcessBusyError) throw error;
    throw scenarioError("The worker could not read or run this scenario. Check the local runner and its files.");
  }
}

export async function closeScenarios(): Promise<void> {
  await stopRunners();
}
