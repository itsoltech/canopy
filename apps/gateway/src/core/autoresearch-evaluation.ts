import { create } from "@bufbuild/protobuf";
import { ResearchMeasurementSchema } from "@canopy/contracts";
import { advancedResearch, type ResearchConfig, type ResearchTrial } from "@canopy/domain/autoresearch";
import { BigDecimal } from "effect";
import { WorkerQueryError } from "../errors.ts";
import { researchHeader } from "../store/autoresearch.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { utf8Prefix } from "../store/provider-history-summary.ts";
import { applyLimits } from "./autoresearch-limits.ts";
import { measured, measurementValues } from "./autoresearch-results.ts";
import { readState, type ResearchState, type ResearchStep } from "./autoresearch-state.ts";
import { requireEvaluatorPlacement, requireResearchPlacement } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreWorkerQuery } from "./core-mentions.ts";
import type { GatewayCore } from "./core.ts";

type Stage = NonNullable<ResearchConfig["stages"]>[number];

type Sample = NonNullable<ResearchTrial["samples"]>[number];

const full: Stage = { name: "full", ratio: 1 };

type Placement = { workerId: string; rootPath: string; experimentId?: string };

type Attempt = {
  placement?: Placement | undefined;
  stage: Stage;
  repetition: number;
  revision: string;
  cache: Uint8Array;
  preflight?: boolean;
  signal?: AbortSignal;
};

async function evaluate(core: GatewayCore, state: ResearchState, attempt: Attempt) {
  const { requestId, run } = state;
  const { workerId, rootPath } = attempt.placement ?? state;
  const { config } = run;
  const { stage, repetition, revision, cache, signal, preflight = false } = attempt;
  const { evaluator, seed, shareCache, timeoutSeconds } = config;
  const baseline = run.phase === "baseline";
  const trial = baseline ? state.origin : run.trials.at(-1);
  const candidateJson = trial?.candidateJson ?? (baseline ? "{}" : "");

  if (config.scenarioPath || !candidateJson || (!baseline && trial?.decision !== "pending"))
    throw new InvalidError("No proposal to measure. Check the research thread.");

  // A v1 worker would ignore the preflight flag and actually execute the script.
  const extended = preflight || advancedResearch(config) || !!trial?.files?.length;
  const { fleet } = config;

  const files =
    !preflight && fleet && (fleet.inputs?.length || fleet.outputPaths.length)
      ? {
          scope: config.projectId,
          inputs: fleet.inputs ?? [],
          outputPaths: stage.name === "full" && repetition === (config.repetitions ?? 1) - 1 ? fleet.outputPaths : [],
        }
      : undefined;

  const requiredCapability = files ? "autoresearch_files_v1" : extended ? "autoresearch_v2" : "autoresearch_v1";
  const capabilities = core.link.connections.get(workerId)?.hello.capabilities;

  if (!capabilities?.includes(requiredCapability) || !capabilities.includes("full_access"))
    throw new InvalidError("Choose an updated worker with Full access enabled to run the evaluator.");

  const result = await coreWorkerQuery(
    core,
    workerId,
    {
      case: "evaluateResearch",
      value: {
        workspace: rootPath,
        revision,
        evaluator,
        experimentId: attempt.placement?.experimentId ?? requestId,
        ...(files && { assetsJson: JSON.stringify(files) }),
        candidateJson,
        timeoutSeconds,
        seed: seed + repetition,
        shareCache,
        cache,
        ...(extended && {
          preflight,
          mutablePaths: [...(config.mutablePaths ?? [])],
          protectedPaths: [...(config.protectedPaths ?? [])],
          files: [...(trial?.files ?? [])],
          containerImage: config.containerImage ?? "",
          evaluatorArgs: [...(config.evaluatorArgs ?? [])],
          stage: stage.name,
          budgetRatio: stage.ratio,
          repetition,
        }),
      },
    },
    timeoutSeconds * 1000 + 60_000,
    { signal, requiredCapability },
  );

  const measurement = result.researchEvaluation;

  if (
    !measurement ||
    measurement.scenarioJson ||
    measurement.transferJson ||
    measurement.transferChunk.length ||
    (!files?.outputPaths.length && measurement.assetsJson && measurement.assetsJson !== "[]") ||
    measurement.assetsJson.length > 16 * 1024 ||
    measurement.durationMs > timeoutSeconds * 1000
  )
    throw new InvalidError("The worker didn’t return a valid measurement. Check the evaluator.");

  return measurement;
}

export async function preflight(core: GatewayCore, state: ResearchState, placement?: Placement): Promise<string> {
  const { revision } = state.run;

  try {
    const result = await evaluate(core, state, {
      preflight: true,
      placement,
      stage: full,
      repetition: 0,
      revision,
      cache: new Uint8Array(),
    });

    if (
      !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(result.revision) ||
      (revision && revision !== result.revision) ||
      result.metricsJson ||
      result.evidence ||
      result.durationMs ||
      result.cache.length
    )
      throw new InvalidError("The worker couldn’t verify the selected commit. Check the project and evaluator.");

    return result.revision;
  } catch (error) {
    if (!(error instanceof WorkerQueryError)) throw error;

    throw new InvalidError("The worker couldn’t validate this experiment. Check the commit, evaluator and runtime.");
  }
}

// A pause takes effect after the claimed trial. Stopping cancels all remaining invocations.
async function currentClaim(core: GatewayCore, state: ResearchState, placement?: Placement) {
  const { actions, options } = core[coreState];

  return actions.transaction(async () => {
    const row = await actions.run(researchHeader(options.userId, state.run.id));
    const current = row && readState(row.stateJson);

    if (
      !current?.sent ||
      current.requestId !== state.requestId ||
      (current.run.status !== "running" && current.run.status !== "paused")
    )
      return;

    if (!(await actions.run(ownerModuleEnabled(options.userId, "threads"))))
      throw new InvalidError("Enable Threads before starting another run.");
    await requireResearchPlacement(core, current);

    if (placement && placement.workerId !== current.workerId) {
      const node = current.run.infrastructure?.nodes.find((n) => n.workerId === placement.workerId);

      if (!node) throw new InvalidError("This worker is no longer assigned to the experiment.");
      await requireEvaluatorPlacement(core, current, node, placement.rootPath);
    }

    // The runner merges suggestions received during this step once, including on a hard limit.
    const { trials, queuedHypotheses } = state.run;

    return { ...current, run: { ...current.run, trials, queuedHypotheses } };
  });
}

// Sum the validated finite values as decimals so a mean of 0.1 and 0.2 ties a 0.15 threshold.
function addMetrics(totals: Map<string, BigDecimal.BigDecimal>, metrics: Sample["metrics"]) {
  const entries = Object.entries(metrics);

  if (totals.size && (totals.size !== entries.length || entries.some(([name]) => !totals.has(name))))
    throw new InvalidError("Return the same metric names in every repetition of a stage.");

  for (const [name, value] of entries) {
    const total = totals.get(name);
    const next = BigDecimal.fromNumberUnsafe(value);
    totals.set(name, total ? BigDecimal.sum(total, next) : next);
  }
}

function stageMean(totals: Map<string, BigDecimal.BigDecimal>, repetitions: number): Sample["metrics"] {
  const count = BigDecimal.fromNumberUnsafe(repetitions);

  return Object.fromEntries(
    Array.from(totals, ([name, total]) => [name, BigDecimal.toNumberUnsafe(BigDecimal.divideUnsafe(total, count))]),
  );
}

function combinedEvidence(lines: string[]) {
  if (!lines.length) return "";
  const joined = lines.join("\n");

  if (Buffer.byteLength(joined) <= 8192) return joined;
  const bytes = Math.floor((8192 - lines.length + 1) / lines.length);

  return lines.map((line) => (Buffer.byteLength(line) <= bytes ? line : utf8Prefix(line, bytes - 3) + "…")).join("\n");
}

export async function measure(
  core: GatewayCore,
  { row, state }: ResearchStep,
  signal: AbortSignal,
  placement?: Placement,
): Promise<{ next: ResearchState; cache: Uint8Array; outputs?: string }> {
  const { config, phase } = state.run;
  const repetitions = config.repetitions ?? 1;
  const stages = [...(config.stages ?? []), full];
  const samples: Sample[] = [];
  const evidence: string[] = [];
  let { revision } = state.run;
  let { cache } = row;
  let metrics: Sample["metrics"] = {};
  let durationMs = 0;
  let pruned = false;
  let outputs = "";

  // The runner durably claimed the whole trial. Only commit the cache and results together
  // once the final stage completes or an earlier stage rules out this proposal.
  for (const stage of stages) {
    const totals = new Map<string, BigDecimal.BigDecimal>();

    for (let repetition = 0; repetition < repetitions; repetition++) {
      const current = samples.length || placement ? await currentClaim(core, state, placement) : state;
      signal.throwIfAborted();

      if (!current) return { next: state, cache: row.cache };
      const limited = applyLimits({ ...current, sent: false }, Date.now());

      if (limited.run.status === "completed") return { next: limited, cache: row.cache };
      const result = await evaluate(core, state, { stage, repetition, revision, cache, signal, placement });
      outputs = result.assetsJson;

      if (stages.length === 1 && repetitions === 1)
        return { next: measured(state, result), cache: result.cache, outputs };

      const values = measurementValues(config, revision, result);
      // Pair the same seeds across stages and proposals. Only the current stage contributes to its mean.
      const seed = config.seed + repetition;
      const sample = { stage: stage.name, repetition, seed, metrics: values.metrics, durationMs: result.durationMs };
      addMetrics(totals, sample.metrics);
      samples.push(sample);
      durationMs += result.durationMs;

      if (values.evidence) evidence.push(`${stage.name} · seed ${seed} — ${values.evidence}`);
      revision = result.revision;
      cache = result.cache;
    }

    metrics = stageMean(totals, repetitions);

    if (phase === "baseline" || stage.threshold === undefined) continue;
    const score = metrics[config.metric]!;
    pruned = config.direction === "min" ? score > stage.threshold : score < stage.threshold;

    if (pruned) break;
  }

  const result = create(ResearchMeasurementSchema, {
    revision,
    cache,
    metricsJson: JSON.stringify(metrics),
    durationMs,
    evidence: combinedEvidence(evidence),
  });

  return { next: measured(state, result, samples, pruned), cache, outputs };
}
