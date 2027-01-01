import { BigDecimal, Schema } from "effect";
import type { ResearchMeasurement } from "@canopy/contracts";
import {
  bestMeasurement,
  documentTarget,
  maxResearchRounds,
  meetsLimit,
  predictionLimit,
  researchMetrics,
  type ResearchConfig,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { citations, searchLimit, sections, structuredReply } from "./autoresearch-answer.ts";
import { proposedItems, reviewedItems, trackDocuments } from "./autoresearch-documents.ts";
import { experimentProposal, proposalStrategy } from "./autoresearch-proposal.ts";
import { finishTrial, nextStep, type ResearchState } from "./autoresearch-state.ts";
import { InvalidError } from "./core-context.ts";

const parseMetrics = Schema.decodeSync(Schema.fromJsonString(researchMetrics));
export const metricName = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;

const invalidParent = () => new InvalidError("Choose the starting point or a completed round.");

// Include room for 64 KiB of code in addition to the proposal and its parameters.
const roundReplyLimit = 128 * 1024;

// The first sync page carries the report alongside the run and up to 256 round summaries.
const inlineReportBytes = 1024 * 1024;

function parentIndex({ optional }: ReturnType<typeof sections>) {
  const value = optional("parent", String(maxResearchRounds).length);

  if (value === undefined) return;

  if (!/^(?:0|[1-9]\d*)$/.test(value) || Number(value) > maxResearchRounds) throw invalidParent();

  return Number(value);
}

// The runner can fetch an old parent before validation. Malformed proposals still get the normal repair turn.
export function proposedParent(text: string): number | undefined {
  const reply = text.trim();

  if (reply.length > roundReplyLimit) return;

  try {
    return parentIndex(sections(reply));
  } catch {
    return;
  }
}

function parentTrial(run: ResearchRun, index: number) {
  if (index === 0 && run.config.mode === "sources") return;
  const parent = run.trials.find((trial) => trial.index === index);

  if (
    !parent ||
    index > run.round ||
    parent.decision === "pending" ||
    (index === 0) !== (parent.decision === "baseline")
  )
    throw invalidParent();

  return parent;
}

function pending(run: ResearchRun, answer: ReturnType<typeof sections>): ResearchTrial {
  const { section, optional } = answer;
  // Replies to earlier prompts always supplied a complete candidate relative to the baseline.
  const parent = parentTrial(run, parentIndex(answer) ?? 0);

  const trial = {
    index: run.round + 1,
    parentIndex: parent?.index ?? 0,
    strategy: proposalStrategy(run.config, answer),
    hypothesis: section("hypothesis", 1000),
    prediction: optional("prediction", predictionLimit),
    falsification: optional("falsification", predictionLimit),
    analysis: section("analysis"),
    metrics: {},
    evidence: "",
    durationMs: 0,
    decision: "pending",
  } as const;

  if (run.config.mode === "sources") {
    if (answer.files.length) throw new InvalidError("Source research does not accept file changes.");

    const sources = citations(section("sources"));
    const items = documentTarget(run.config) ? proposedItems(trial.analysis, sources) : undefined;

    return { ...trial, sources, items, candidateJson: "" };
  }

  if (run.config.directed && (answer.files.length || optional("parameters", 20000)))
    throw new InvalidError("Leave the implementation to the implementer.");

  return { ...trial, sources: [], candidateJson: parent?.candidateJson ?? "{}", files: parent?.files };
}

function implementation(run: ResearchRun, answer: ReturnType<typeof sections>) {
  const trial = run.trials.at(-1);
  const parent = parentIndex(answer);
  const strategy = answer.optional("strategy", 32)?.toLowerCase();

  if (
    !run.config.directed ||
    run.config.mode !== "measure" ||
    !trial ||
    trial.decision !== "pending" ||
    trial.index !== run.round + 1 ||
    (parent !== undefined && parent !== trial.parentIndex) ||
    (strategy && strategy !== trial.strategy)
  )
    throw invalidParent();

  // Only the director sets the hypothesis, prediction, falsification and parent.
  return experimentProposal(run, trial, answer);
}

function proposalStep(state: ResearchState, answer: ReturnType<typeof sections>) {
  const { run } = state;
  const memoryQuery = answer.optional("search", searchLimit) ?? (run.implementing ? run.memoryQuery : undefined);

  if (memoryQuery && /[\r\n\0]/.test(memoryQuery)) throw new InvalidError("Use one line for the search phrase.");
  const queuedHypotheses = state.queuedProposal ? run.queuedHypotheses?.slice(1) : run.queuedHypotheses;

  if (run.implementing) {
    const trial = implementation(run, answer);

    return nextStep(state, {
      phase: "measure",
      implementing: false,
      queuedHypotheses,
      memoryQuery,
      trials: [...run.trials.slice(0, -1), trial],
    });
  }

  const trial = pending(run, answer);

  if (run.config.mode === "sources")
    return nextStep(trackDocuments(state, trial), {
      phase: "review",
      queuedHypotheses,
      memoryQuery,
      trials: [...run.trials, trial],
    });

  if (run.config.directed)
    return nextStep(state, { phase: "research", implementing: true, memoryQuery, trials: [...run.trials, trial] });

  return nextStep(state, {
    phase: "measure",
    queuedHypotheses,
    memoryQuery,
    trials: [...run.trials, experimentProposal(run, trial, answer)],
  });
}

function reviewed(state: ResearchState, text: string) {
  const trial = state.run.trials.at(-1);
  const { section, optional, files } = sections(text, !!trial?.items);
  const verdict = section("verdict").toLowerCase().replace(/\.$/, "");

  if (
    files.length ||
    !trial ||
    trial.decision !== "pending" ||
    (verdict !== "supported" && verdict !== "contradicted" && verdict !== "uncertain")
  )
    throw new InvalidError("Check the verdict in the review thread.");
  const checked = citations(section("sources"));

  const original = trial.items && new Set(trial.sources);

  const sources = original
    ? [...trial.sources, ...new Set(checked.filter((url) => !original.has(url)))]
    : [...new Set([...trial.sources, ...checked])];

  // Without citations a claim must stay open, even if a model says it was verified.
  const decision = trial.sources.length && checked.length ? verdict : "uncertain";

  const evidence = section("evidence");

  if (!trial.items) return finishTrial(state, { ...trial, sources, decision, evidence });
  const { items, notes } = reviewedItems(trial.items, optional("checks") ?? "", checked, sources, state.repair);

  const result: ResearchTrial = {
    ...trial,
    items,
    sources,
    decision,
    evidence: `### Individual checks\n\n${notes}\n\n### Round review\n\n${evidence}`,
  };

  return finishTrial(trackDocuments(state, result), result);
}

function finalReport(text: string, run: ResearchRun) {
  if (!text) throw new InvalidError("The report was empty. Write the findings in Markdown.");

  if (structuredReply(text))
    throw new InvalidError("The report contained JSON. Write the findings in Markdown without JSON blocks or records.");

  // saveStep adds a short gateway-generated inventory summary for collections, including on hard stops.
  const limit = documentTarget(run.config) ? inlineReportBytes - 512 : inlineReportBytes;

  if (text.length <= limit && Buffer.byteLength(JSON.stringify(text)) <= limit) return text;

  // Even the worst-case JSON escape takes at most six bytes per UTF-16 code unit.
  const notice = "This preview shows part of the report. Open the research thread for the full text.";
  const available = limit - Buffer.byteLength(JSON.stringify(notice + "\n\n…"));
  const excerpt = text.slice(0, Math.floor(available / 6)).replace(/[\uD800-\uDBFF]$/, "");

  return notice + "\n\n" + excerpt + "…";
}

export function agentResult(state: ResearchState, reply: string) {
  const { run } = state;
  const text = reply.trim();

  try {
    if (run.phase !== "report" && text.length > roundReplyLimit)
      throw new InvalidError(`Shorten the reply from ${text.length} to at most ${roundReplyLimit} characters.`);

    if (/^##[ \t]+Exhausted[ \t]*\r?\n\s*Yes$/i.test(text)) {
      if (run.phase !== "research" || run.implementing || !run.config.stopOnExhaustion)
        throw new InvalidError("This step requires a complete response.");

      if (run.queuedHypotheses?.length) {
        if (state.queuedProposal) throw new InvalidError("Address the queued hypothesis before ending the search.");

        // A suggestion arrived while this turn was in flight. Start a fresh proposal with it.
        return nextStep(state, {});
      }

      return nextStep(state, { phase: "report", stopReason: "exhausted" });
    }

    if (run.phase === "report") return nextStep(state, { status: "completed", report: finalReport(text, run) });

    if (run.phase === "review") return reviewed(state, text);

    return proposalStep(state, sections(text));
  } catch (error) {
    if (state.repair) {
      if (run.phase === "report")
        throw new InvalidError("Canopy couldn’t use the revised report. Check the last reply in the research thread.");

      throw new InvalidError("Canopy couldn’t read the agent’s reply. Check the research thread.");
    }

    // Only send our own validation messages. Parser errors may contain untrusted reply content.
    return nextStep(
      state,
      {},
      error instanceof InvalidError ? error.message : "Check the required headings and values.",
    );
  }
}

export function decide(state: ResearchState, metrics: ResearchTrial["metrics"]) {
  const { config } = state.run;

  if (!meetsLimit(config, metrics)) return "guardrail";
  const reference = bestMeasurement(state.run);

  if (!reference) return "qualified";
  const score = metrics[config.metric]!;
  const previous = reference.metrics[config.metric]!;
  const higher = config.direction === "min" ? previous : score;
  const lower = config.direction === "min" ? score : previous;

  if (higher <= lower) return "rejected";

  if (!config.minimumDelta) return "improved";

  // The schemas require finite numbers. Subtract their decimal values so 0.3 - 0.2 meets a threshold of 0.1.
  const delta = BigDecimal.subtract(BigDecimal.fromNumberUnsafe(higher), BigDecimal.fromNumberUnsafe(lower));

  return BigDecimal.isGreaterThanOrEqualTo(delta, BigDecimal.fromNumberUnsafe(config.minimumDelta))
    ? "improved"
    : "rejected";
}

export function measurementValues(config: ResearchConfig, revision: string, result: ResearchMeasurement) {
  const { metricsJson, cache } = result;

  if (
    !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(result.revision) ||
    (revision && revision !== result.revision) ||
    metricsJson.length > 8192 ||
    Buffer.byteLength(result.evidence) > 8192 ||
    cache.length > (config.shareCache ? 262144 : 0)
  )
    throw new InvalidError("The measurement doesn’t match this run. Check the project and worker.");

  const metrics = parseMetrics(metricsJson);
  const keys = Object.keys(metrics);

  if (
    keys.length > 32 ||
    keys.some((key) => !metricName.test(key)) ||
    !keys.includes(config.metric) ||
    (config.guardMetric && !keys.includes(config.guardMetric)) ||
    config.guards?.some(({ metric }) => !keys.includes(metric)) ||
    config.objectives?.some(({ metric }) => !keys.includes(metric))
  )
    throw new InvalidError("The evaluator returned unexpected metrics. Check the metric names.");

  const evidence = structuredReply(result.evidence)
    ? "The evaluator returned structured data. Use plain text for the evidence."
    : result.evidence;

  return { metrics, evidence };
}

export function measured(
  state: ResearchState,
  result: ResearchMeasurement,
  samples?: ResearchTrial["samples"],
  pruned?: boolean,
) {
  const { revision, config, phase } = state.run;
  const { metrics, evidence } = measurementValues(config, revision, result);
  const measurement = { metrics, evidence, durationMs: result.durationMs, samples };

  if (phase === "baseline")
    return finishTrial(
      state,
      {
        index: 0,
        hypothesis: "Baseline",
        candidateJson: state.origin?.candidateJson ?? "{}",
        files: state.origin?.files,
        decision: "baseline",
        analysis: "",
        sources: [],
        ...measurement,
      },
      result.revision,
    );

  const trial = state.run.trials.at(-1);

  if (!trial || trial.decision !== "pending") throw new InvalidError("No proposal to measure. Start a new run.");

  return finishTrial(state, {
    ...trial,
    ...measurement,
    pruned,
    decision: pruned ? "rejected" : decide(state, metrics),
  });
}
