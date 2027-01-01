import {
  researchStrategies,
  validResearchPath,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { redactCredentials } from "@canopy/domain/failures";
import {
  isJsonObject,
  isNumber,
  isString,
  listOf,
  num,
  objectOf,
  str,
  type JsonObject,
  type JsonValue,
} from "@canopy/domain/json";
import { Masker, maskText } from "../import/masking.ts";
import { metricName, scenarioError } from "./scenario-config.ts";

const invalid = () => scenarioError("The runner saved an incomplete or incompatible scenario result.");

const counter = (value: JsonValue | undefined) => {
  const n = Math.round(num(value));

  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

// Only project structured research fields. In particular no diagnostic reasons, stdout, metadata,
// paths, transcripts, CLI report or config fragments should travel over the worker link.
function researchText(config: JsonObject) {
  const secrets: string[] = [];

  function collect(value: JsonObject) {
    for (const [key, entry] of Object.entries(value)) {
      if (key === "env") secrets.push(...Object.values(objectOf(entry)).filter(isString));
      else if (isJsonObject(entry)) collect(entry);
    }
  }

  collect(config);
  const masker = new Masker(secrets);

  return (value: JsonValue | undefined, length: number) => {
    const text = str(value).replaceAll("\0", "").trim();

    if (!text || text.length > 32_768 || /^\s*(?:\x60{3}|~{3})json\b/im.test(text)) return "";

    if (/^\s*[[{]/m.test(text)) return "";

    return redactCredentials(maskText(text, masker)).slice(0, length);
  };
}

type Clean = ReturnType<typeof researchText>;

function metrics(value: JsonValue | undefined, metric: string, clean: Clean) {
  const source = objectOf(value);
  const entries: [string, number][] = [];
  const primary = source[metric];

  if (isNumber(primary) && Number.isFinite(primary)) entries.push([metric, primary]);

  for (const [name, score] of Object.entries(source)) {
    if (entries.length >= 32) break;

    if (name === metric || !metricName.test(name) || !isNumber(score) || !Number.isFinite(score)) continue;

    if (clean(name, 64) === name) entries.push([name, score]);
  }

  return Object.fromEntries(entries);
}

function samples(evaluation: JsonObject, metric: string, clean: Clean) {
  const result: NonNullable<ResearchTrial["samples"]>[number][] = [];
  const stages = listOf(evaluation["stages"]);
  let bytes = 0;

  for (const stage of stages.length ? stages : [evaluation]) {
    const part = objectOf(stage);

    for (const item of listOf(part["attempts"])) {
      const attempt = objectOf(item);

      if (!isJsonObject(attempt["metrics"])) continue;

      const sample = {
        stage: clean(attempt["stage"] ?? part["name"], 40) || "full",
        repetition: counter(attempt["repetition"]),
        seed: counter(attempt["seed"]),
        metrics: metrics(attempt["metrics"], metric, clean),
        durationMs: counter(attempt["durationMs"]),
      };

      bytes += Buffer.byteLength(JSON.stringify(sample));

      if (bytes > 48 * 1024 || result.length === 112) return result;
      result.push(sample);
    }
  }

  return result;
}

function decision(result: JsonObject): Pick<ResearchTrial, "decision" | "evidence"> {
  switch (result["status"]) {
    case "promote":
    case "keep":
      return { decision: "improved", evidence: "The runner promoted this experiment to leader." };
    case "retain":
      return { decision: "rejected", evidence: "The runner retained this branch for further exploration." };
    case "pruned":
      return { decision: "rejected", evidence: "The runner ended evaluation at an intermediate stage." };
    case "inconclusive":
      return { decision: "rejected", evidence: "The comparison was inconclusive." };
    case "failure":
      return { decision: "rejected", evidence: "The experiment failed. Check the local runner for details." };
    case "discard":
    case "reject":
      if (listOf(result["reasons"]).some((r) => /Guardrail metric|below minimum|above maximum|over limit/.test(str(r))))
        return { decision: "guardrail", evidence: "The experiment failed a guardrail." };

      return { decision: "rejected", evidence: "The runner discarded this experiment." };
    default:
      throw invalid();
  }
}

function candidate(plan: JsonObject, clean: Clean) {
  const entries = Object.entries(objectOf(plan["searchSuggestion"]));
  const params: [string, string | number | boolean][] = [];

  for (const [key, value] of entries) {
    if (params.length >= 32) break;

    // Deterministic sweeps use "file:path" to distinguish equal parameter names in two files.
    const colon = key.indexOf(":");

    if (colon >= 0 && !validResearchPath(key.slice(0, colon))) continue;

    if (!metricName.test(key.slice(colon + 1)) || clean(key, 321) !== key) continue;

    if (/token|password|credential|secret|api[_-]?key|__proto__|constructor|prototype/i.test(key)) continue;

    if (isString(value)) params.push([key, clean(value, 128)]);
    else if (value === true || value === false || (isNumber(value) && Number.isFinite(value)))
      params.push([key, value]);
  }

  return JSON.stringify(Object.fromEntries(params));
}

function projectTrial(
  record: JsonObject,
  index: number,
  parentIndex: number,
  metric: string,
  clean: Clean,
): ResearchTrial {
  const evaluation = objectOf(record["evaluation"]);
  const plan = objectOf(record["plan"]);
  const review = clean(objectOf(record["proposalReview"])["summary"], 1000);
  const strategy = researchStrategies.find((s) => record["strategy"] === s);
  const result = objectOf(record["decision"]);
  const attempts = samples(evaluation, metric, clean);
  const values = metrics(evaluation["aggregatedMetrics"], metric, clean);

  if (evaluation["ok"] === true && !Object.hasOwn(values, metric)) throw invalid();

  const common = {
    index,
    sources: [],
    metrics: values,
    durationMs: counter(evaluation["totalDurationMs"] ?? objectOf(record["accounting"])["evaluatorDurationMs"]),
    ...(attempts.length && { samples: attempts }),
  };

  if (!index)
    return {
      ...common,
      hypothesis: "Baseline",
      candidateJson: "{}",
      decision: "baseline",
      analysis: "",
      evidence:
        evaluation["ok"] === true ? "The runner evaluated the starting configuration." : "Baseline evaluation failed.",
    };

  return {
    ...common,
    parentIndex,
    hypothesis: clean(plan["hypothesis"], 1000) || `Experiment ${index}`,
    prediction: clean(plan["expectedEffect"], 400),
    falsification: clean(plan["falsificationCriterion"], 400),
    analysis: clean(objectOf(record["conclusion"])["summary"], 4000),
    candidateJson: candidate(plan, clean),
    ...(strategy && { strategy }),
    ...(review && { review }),
    ...((result["status"] === "pruned" || evaluation["pruned"] === true) && { pruned: true }),
    ...decision(result),
  };
}

export function projectResults(
  state: JsonObject,
  config: JsonObject,
  metric: string,
  status: ResearchRun["status"],
  after: number,
) {
  const records = listOf(state["experiments"]);
  const indices = new Map([["baseline", 0]]);
  let pruned = 0;
  let failed = 0;
  let costUsd = 0;
  let tokens = 0;

  for (const [offset, record] of records.entries()) {
    if (!isJsonObject(record) || record["index"] !== offset + 1) throw invalid();
    const id = str(record["id"]);

    if (!id || indices.has(id)) throw invalid();
    indices.set(id, offset + 1);
    const outcome = objectOf(record["decision"])["status"];

    if (outcome === "pruned") pruned++;

    if (outcome === "failure") failed++;
    const usage = objectOf(objectOf(record["accounting"])["agentUsage"]);
    costUsd += Math.max(0, num(usage["costUsd"]));
    tokens += counter(usage["totalTokens"]);
  }

  if (!Number.isFinite(costUsd) || !Number.isSafeInteger(tokens)) throw invalid();
  const trials: ResearchTrial[] = [];
  const clean = researchText(config);
  let bytes = 0;

  for (let index = after + 1; index <= records.length && trials.length < 64; index++) {
    const record: JsonObject = index ? objectOf(records[index - 1]) : { evaluation: objectOf(state["baseline"]) };
    const parent = index ? indices.get(str(record["parentId"]) || "baseline") : 0;

    if (parent === undefined || (index && parent >= index)) throw invalid();
    const trial = projectTrial(record, index, parent, metric, clean);
    bytes += Buffer.byteLength(JSON.stringify(trial));

    if (bytes > 512 * 1024) break;
    trials.push(trial);
  }

  const more = after + trials.length < records.length;

  if (more || status === "running" || status === "paused") return { trials, more, costUsd, tokens };

  const leader = indices.get(str(objectOf(state["researchGraph"])["leaderId"]));
  const score = objectOf(state["acceptedMetrics"])[metric];
  const baseline = objectOf(objectOf(state["baseline"])["aggregatedMetrics"])[metric];
  const best = objectOf(state["bestObserved"]);
  const observed = objectOf(best["metrics"])[metric];
  const bestIndex = indices.get(str(best["experimentId"]));

  const report = [
    "## Scenario results",
    `The run ${status} after ${records.length} experiment${records.length === 1 ? "" : "s"}.`,
    isNumber(baseline) && Number.isFinite(baseline) && `The baseline scored ${baseline} on ${metric}.`,
    isNumber(score) &&
      Number.isFinite(score) &&
      leader &&
      `The selected experiment #${leader} scored ${score} on ${metric}.`,
    bestIndex &&
      bestIndex !== leader &&
      isNumber(observed) &&
      Number.isFinite(observed) &&
      `Experiment #${bestIndex} had the best observed ${metric} at ${observed}.`,
    (failed || pruned) && `Of these experiments, ${pruned} ended early and ${failed} failed.`,
    `The runner reported ${tokens} model tokens and $${costUsd.toFixed(4)} in model costs.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { trials, more, costUsd, tokens, report };
}
