import { maxResearchRounds, researchRun, researchTrial, type ResearchRun } from "@canopy/domain/autoresearch";
import { Schema } from "effect";
import { WorkerQueryError } from "../errors.ts";
import { saveResearchTrial } from "../store/autoresearch-trials.ts";
import { structuredReply } from "./autoresearch-answer.ts";
import { metricName } from "./autoresearch-results.ts";
import { researchStep, saveStep, type ResearchState } from "./autoresearch-state.ts";
import { requireResearchPlacement, researchTarget } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreWorkerQuery } from "./core-mentions.ts";
import type { GatewayCore } from "./core.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

const response = Schema.Struct({
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  metric: Schema.String.check(Schema.isPattern(metricName)),
  direction: Schema.Literals(["min", "max"]),
  summary: Schema.String.check(Schema.isMaxLength(4000)),
  status: researchRun.fields.status,
  trials: Schema.Array(researchTrial).check(Schema.isMaxLength(64)),
  more: Schema.Boolean,
  costUsd: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  tokens: researchRun.fields.tokens,
  rounds: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxResearchRounds }))),
  report: Schema.optional(Schema.String.check(Schema.isMaxLength(32000))),
});

type Result = typeof response.Type;

type Command = "validate" | "start" | "poll" | "pause" | "resume" | "stop" | "enqueue";

const decode = Schema.decodeSync(Schema.fromJsonString(response));

const invalid = () =>
  new InvalidError("The runner returned results that don’t match the scenario. Check the run on the worker.");

function readResult(json: string, after: number) {
  let result: Result;

  try {
    if (Buffer.byteLength(json) > 1024 * 1024) throw invalid();
    result = decode(json);
  } catch {
    throw invalid();
  }

  if ((result.more && !result.trials.length) || structuredReply(result.summary) || structuredReply(result.report ?? ""))
    throw invalid();

  for (const [offset, trial] of result.trials.entries()) {
    if (
      trial.index !== after + offset + 1 ||
      trial.durationMs < 0 ||
      trial.files?.length ||
      trial.sources.length ||
      trial.decision === "pending" ||
      trial.hypothesis.length > 1000 ||
      trial.brief ||
      Object.keys(trial.metrics).length > 32 ||
      (trial.index === 0) !== (trial.decision === "baseline") ||
      (trial.index > 0 && (trial.parentIndex === undefined || trial.parentIndex >= trial.index)) ||
      [trial.hypothesis, trial.analysis, trial.evidence, trial.review, trial.prediction, trial.falsification].some(
        (text) => text && structuredReply(text),
      )
    )
      throw invalid();
  }

  return result;
}

async function command(
  core: GatewayCore,
  state: ResearchState,
  action: Command,
  signal?: AbortSignal,
  hypothesis?: string,
) {
  const { run, rootPath, workerId, requestId } = state;
  const { scenarioPath: path, scenarioDigest, metric, direction } = run.config;
  const digest = action === "validate" ? "" : scenarioDigest;
  const after = run.phase === "baseline" ? -1 : run.round;

  if (!path || digest === undefined) throw invalid();
  const scenarioJson = JSON.stringify({ action, path, digest, after, hypothesis });

  // The gateway-generated request ID, independent of any client-supplied run ID,
  // identifies one job for this owner on the worker across retries and restarts.
  const result = await coreWorkerQuery(
    core,
    workerId,
    {
      case: "evaluateResearch",
      value: { workspace: rootPath, experimentId: requestId, timeoutSeconds: 60, scenarioJson },
    },
    75000,
    { requiredCapability: "autoresearch_v2", signal },
  );

  const data = readResult(result.researchEvaluation?.scenarioJson ?? "", after);

  if (digest && (data.digest !== digest || data.direction !== direction || data.metric !== metric)) throw invalid();

  return data;
}

function scenarioIssue(error: InvalidError | undefined) {
  if (error instanceof WorkerQueryError) {
    if (error.code === "AUTORESEARCH_SCENARIO" && error.message.includes("CANOPY_RESEARCH_RUNNER"))
      return "Install the scenario runner on the worker and set CANOPY_RESEARCH_RUNNER to its absolute path.";

    if (error.code === "AUTORESEARCH_SCENARIO" && error.message.includes("scenario changed"))
      return "The scenario file changed. Validate it again before starting.";

    if (error.code === "AUTORESEARCH_SCENARIO" && error.message.includes("save the baseline"))
      return "Wait for the runner to save the baseline and try again.";

    return "The worker couldn’t confirm the scenario command. Check the runner, scenario file and local dependencies.";
  }

  if (error instanceof InvalidError && !/[{}]|\bjson\b/i.test(error.message)) return error.message.slice(0, 500);

  return "Canopy lost contact with the scenario runner. Check the worker and the local run.";
}

export async function validateScenario(core: GatewayCore, state: ResearchState) {
  try {
    const { digest, metric, direction, summary, rounds } = await command(core, state, "validate");

    return {
      config: { ...state.run.config, scenarioDigest: digest, metric, direction, rounds: rounds ?? 0 },
      revision: "",
      summary,
    };
  } catch (error) {
    throw new InvalidError(scenarioIssue(error instanceof InvalidError ? error : undefined));
  }
}

// Serialize controls with admission and polling, without retaining a SQLite write lock over RPC.
const commands = new Map<string, Promise<void>>();

async function serialized<T>(key: string, fn: () => Promise<T>) {
  const previous = commands.get(key);
  const next = Promise.withResolvers<void>();
  commands.set(key, next.promise);

  try {
    await previous;

    return await fn();
  } finally {
    next.resolve();

    if (commands.get(key) === next.promise) commands.delete(key);
  }
}

async function storeResult(core: GatewayCore, id: string, result: Result) {
  const { actions, options } = core[coreState];

  return actions.transaction(async () => {
    const { row, state } = await researchStep(core, id);
    const { run } = state;
    let evaluatorMs = run.evaluatorMs ?? 0;

    for (const trial of result.trials) {
      await actions.run(saveResearchTrial(options.userId, id, row.revision + 1, trial));
      evaluatorMs += trial.durationMs;
    }

    const last = result.trials.at(-1);
    const status = result.more ? "running" : result.status;

    const next: ResearchRun = {
      ...run,
      phase: last ? "research" : run.phase,
      status,
      round: last?.index ?? run.round,
      scenarioSummary: result.summary,
      evaluatorMs,
      tokens: result.tokens ?? run.tokens,
      costUsd: result.costUsd ?? run.costUsd,
      report: result.report ?? run.report,
      error: status === "failed" ? "The scenario failed. Check the run on the worker." : "",
    };

    if (
      state.sent &&
      !last &&
      run.status === status &&
      run.error === next.error &&
      run.scenarioSummary === next.scenarioSummary &&
      run.tokens === next.tokens &&
      run.costUsd === next.costUsd &&
      run.report === next.report
    )
      return run;

    return saveStep(core, row, { ...state, launching: undefined, sent: true, run: next });
  });
}

export async function advanceScenario(core: GatewayCore, id: string, signal: AbortSignal) {
  await serialized(id, async () => {
    const { state } = await researchStep(core, id);
    const { run } = state;

    if (run.status !== "running" || signal.aborted || !core.link.connections.get(state.workerId)?.isOpen) return;

    let admitted = state;

    try {
      await requireThreadModule(core);
      await researchTarget(core, run.config, state);
      await requireResearchPlacement(core, state);
      signal.throwIfAborted();

      // A restart after delivery but before acknowledgement must not turn a remote stop into a local-only stop.
      if (!state.sent && !state.launching) {
        await core[coreState].actions.transaction(async () => {
          const { row } = await researchStep(core, id);
          await requireResearchPlacement(core, state);
          await saveStep(core, row, { ...state, launching: true });
        });
        admitted = { ...state, launching: true };
      }

      const result = await command(core, state, state.sent ? "poll" : "start", signal);
      await storeResult(core, id, result);
    } catch (error) {
      if (signal.aborted) return;
      // Retry an ambiguous delivery using the same job. A rejected launch cannot be
      // retried blindly. After launch retain the controls until we know the final status.
      const message = scenarioIssue(error instanceof InvalidError ? error : undefined);

      const rejected =
        !state.sent &&
        error instanceof InvalidError &&
        (!(error instanceof WorkerQueryError) || error.code === "AUTORESEARCH_SCENARIO");

      if (run.error === message && !rejected) return;
      await core[coreState].actions.transaction(async () => {
        const current = await researchStep(core, id);
        await saveStep(core, current.row, {
          ...admitted,
          run: { ...run, error: message, status: rejected ? "failed" : "running" },
        });
      });
    }
  });
}

export async function controlScenario(core: GatewayCore, id: string, action: string, hypothesis?: string) {
  if (action !== "pause" && action !== "resume" && action !== "stop" && action !== "enqueue")
    throw new InvalidError("Choose a scenario action.");

  return serialized(id, async () => {
    const { row, state } = await researchStep(core, id);
    const { run } = state;
    const status = ({ pause: "paused", stop: "stopped", resume: "running", enqueue: "running" } as const)[action];

    if (action !== "enqueue" && status === run.status) return run;

    if (run.status !== "paused" && run.status !== "running") throw new InvalidError("This scenario has ended.");

    if (action === "resume" || action === "enqueue") await requireThreadModule(core);

    if (!state.sent && !state.launching) {
      if (action === "enqueue") throw new InvalidError("Wait for the scenario to start before adding a hypothesis.");

      return saveStep(core, row, { ...state, run: { ...run, status } });
    }

    await researchTarget(core, run.config, state);
    await requireResearchPlacement(core, state);

    try {
      const data = await command(core, state, action, undefined, hypothesis);

      return await storeResult(core, id, data);
    } catch (error) {
      throw new InvalidError(scenarioIssue(error instanceof InvalidError ? error : undefined));
    }
  });
}
