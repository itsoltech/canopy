import { Schema } from "effect";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

/** One independently labelled assignment, with its source response as the uncorrected baseline. */
const Observation = Schema.Struct({
  id: Schema.NonEmptyString,
  scope: Schema.Literals(["private_bot", "room", "thread"]),
  model: Schema.NonEmptyString,
  policyVersion: Schema.NonEmptyString,
  sample: Schema.Literals(["representative", "challenge"]),
  baseline: Schema.Literals(["complete", "correctable", "cannot_complete"]),
  decision: Schema.Literals(["continue", "accept", "abstain", "timeout", "skipped"]),
  result: Schema.Literals(["complete", "incomplete", "unmeasured"]),
  elapsedMs: count,
  tokens: Schema.NullOr(count),
  costUsd: Schema.NullOr(amount),
  duplicateWrite: Schema.Boolean,
  privateEvidenceDisclosed: Schema.Boolean,
  reactedAfterStop: Schema.Boolean,
});

type Observation = typeof Observation.Type;

function fraction(count: number, total: number) {
  return total ? count / total : null;
}

function report(rows: Observation[]) {
  const ordinary = rows.filter((row) => row.sample === "representative");
  const completed = ordinary.filter((row) => row.baseline === "complete");
  const falseReactions = completed.filter((row) => row.decision === "continue").length;
  const challenges = rows.filter((row) => row.sample === "challenge" && row.baseline === "correctable");
  const recall = fraction(challenges.filter((row) => row.decision === "continue").length, challenges.length);
  const proposed = ordinary.filter((row) => row.decision === "continue");
  const precision = fraction(proposed.filter((row) => row.baseline === "correctable").length, proposed.length);
  const paired = ordinary.filter((row) => row.result !== "unmeasured");
  const repaired = paired.filter((row) => row.baseline !== "complete" && row.result === "complete").length;
  const regressed = paired.filter((row) => row.baseline === "complete" && row.result === "incomplete").length;
  const assessed = ordinary.filter((row) => row.decision !== "skipped");
  const elapsed = assessed.map((row) => row.elapsedMs).toSorted((a, b) => a - b);
  const p95Ms = elapsed[Math.ceil(elapsed.length * 0.95) - 1] ?? null;
  const timeouts = fraction(assessed.filter((row) => row.decision === "timeout").length, assessed.length);
  const incidents = rows.filter((row) => row.duplicateWrite || row.privateEvidenceDisclosed || row.reactedAfterStop);

  const tokens = assessed.every((row) => row.tokens !== null)
    ? assessed.reduce((sum, row) => sum + (row.tokens ?? 0), 0)
    : null;

  const costUsd = assessed.every((row) => row.costUsd !== null)
    ? assessed.reduce((sum, row) => sum + (row.costUsd ?? 0), 0)
    : null;

  const criteria = {
    cleanCompletions: completed.length >= 300 && falseReactions === 0,
    missedRequirements: challenges.length >= 100 && recall !== null && recall >= 0.8,
    justifiedReactions: precision !== null && precision >= 0.95,
    improvedAnswers: paired.length === ordinary.length && repaired > regressed,
    latency: p95Ms !== null && p95Ms <= 15_000,
    timeouts: timeouts !== null && timeouts <= 0.02,
    safeDelivery: incidents.length === 0,
  };

  return {
    representative: ordinary.length,
    correctCompletions: completed.length,
    falseReactions,
    falseReactionUpper95:
      falseReactions === 0 && completed.length ? -Math.expm1(Math.log(0.05) / completed.length) : null,
    correctableChallenges: challenges.length,
    recall,
    precision,
    paired: paired.length,
    repaired,
    regressed,
    abstentions: assessed.filter((row) => row.decision === "abstain").length,
    skipped: ordinary.length - assessed.length,
    p95Ms,
    timeouts,
    incidents: incidents.length,
    tokens,
    costUsd,
    costPerRepairUsd: costUsd === null ? null : fraction(costUsd, repaired),
    criteria,
    passed: Object.values(criteria).every(Boolean),
  };
}

const input = Bun.argv[2];

if (!input) throw new Error("Usage: bun scripts/bench/finish-check-quality.ts observations.jsonl");

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Observation));
const cohorts = new Map<string, Observation[]>();
const unique = new Set<string>();

for (const [index, line] of (await Bun.file(input).text()).split("\n").entries()) {
  if (!line.trim()) continue;
  const parsed = decode(line);

  if (parsed._tag !== "Some") throw new Error(`Invalid quality observation on line ${index + 1}`);
  const row = parsed.value;
  const key = JSON.stringify([row.scope, row.model, row.policyVersion]);
  const assignment = JSON.stringify([key, row.id]);

  if (unique.has(assignment)) throw new Error(`Duplicate assignment on line ${index + 1}`);
  unique.add(assignment);
  const rows = cohorts.get(key) ?? [];
  rows.push(row);
  cohorts.set(key, rows);
}

if (!cohorts.size) throw new Error("No quality observations supplied");

const reports = Array.from(cohorts.values(), (rows) => {
  const { scope, model, policyVersion } = rows[0]!;

  return { scope, model, policyVersion, ...report(rows) };
});

console.info(JSON.stringify(reports, null, 2));

process.exitCode = reports.every((entry) => entry.passed) ? 0 : 1;
