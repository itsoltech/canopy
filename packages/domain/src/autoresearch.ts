import { PermissionMode, Provider } from "@canopy/contracts";
import { Schema } from "effect";
import { copySafePath } from "./workspace-copy-path.ts";

import { researchItem } from "./autoresearch-documents.ts";
import { researchAgent, researchAssets, researchFleet, researchInfrastructure } from "./autoresearch-fleet.ts";

export * from "./autoresearch-documents.ts";

export * from "./autoresearch-fleet.ts";

const text = (limit: number) => Schema.String.check(Schema.isMaxLength(limit));
const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const direction = Schema.Literals(["min", "max"]);
export const researchPageSize = 256;
export const researchTextLimit = 4000;
export const maxResearchRounds = 2_147_483_647;
const roundIndex = integer(0, maxResearchRounds);
const positive = Schema.Finite.check(Schema.isGreaterThan(0));
const counter = integer(0, Number.MAX_SAFE_INTEGER);

export const researchStrategies = [
  "auto",
  "explore",
  "exploit",
  "backtrack",
  "replicate",
  "falsify",
  "optimize",
  "ablate",
  "merge",
  "ensemble",
] as const;

const paths = Schema.Array(text(256)).check(Schema.isMaxLength(32));
const objective = Schema.Struct({ metric: text(64), direction });
const guard = Schema.Struct({ ...objective.fields, limit: Schema.Finite });

const stage = Schema.Struct({
  name: text(40),
  ratio: positive.check(Schema.isLessThan(1)),
  threshold: Schema.optional(Schema.Finite),
});

export const researchConfig = Schema.Struct({
  // Older clients and persisted runs only offered Ask first.
  permissionMode: Schema.optional(
    Schema.Literals([
      PermissionMode.ASK,
      PermissionMode.ACCEPT_EDITS,
      PermissionMode.READ_ONLY,
      PermissionMode.FULL_AUTO,
      PermissionMode.FULL_ACCESS,
    ]),
  ),
  fleet: Schema.optional(researchFleet),
  autoAgents: Schema.optional(Schema.Boolean),
  assignments: Schema.optional(Schema.Array(researchAgent).check(Schema.isMaxLength(3))),
  effort: Schema.optional(text(64)),
  implementerModel: Schema.optional(text(256)),
  implementerEffort: Schema.optional(text(64)),
  reviewerModel: Schema.optional(text(256)),
  reviewerEffort: Schema.optional(text(64)),
  instructions: Schema.optional(text(researchTextLimit)),
  strategy: Schema.optional(Schema.Literals(researchStrategies)),
  directed: Schema.optional(Schema.Boolean),
  mutablePaths: Schema.optional(paths),
  protectedPaths: Schema.optional(paths),
  containerImage: Schema.optional(text(256)),
  evaluatorArgs: Schema.optional(Schema.Array(text(512)).check(Schema.isMaxLength(32))),
  minimumDelta: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  guards: Schema.optional(Schema.Array(guard).check(Schema.isMaxLength(16))),
  objectives: Schema.optional(Schema.Array(objective).check(Schema.isMaxLength(8))),
  repetitions: Schema.optional(integer(1, 16)),
  stages: Schema.optional(Schema.Array(stage).check(Schema.isMaxLength(6))),
  sweep: Schema.optional(
    Schema.Struct({
      parameter: text(64),
      values: Schema.Array(Schema.Finite).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    }),
  ),
  fromRunId: Schema.optional(text(64)),
  fromIndex: Schema.optional(roundIndex),
  scenarioPath: Schema.optional(text(256)),
  scenarioDigest: Schema.optional(text(64)),
  validatedRevision: Schema.optional(text(64)),
  mode: Schema.Literals(["sources", "measure"]),
  question: text(researchTextLimit),
  projectId: text(64),
  workspaceId: text(64),
  provider: Schema.Literals([Provider.CLAUDE, Provider.CODEX, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP]),
  profileId: text(256),
  model: text(256),
  // Zero is an explicit choice to run until another condition or manual stop.
  rounds: roundIndex,
  maxMinutes: Schema.optional(positive),
  budgetUsd: Schema.optional(positive),
  target: Schema.optional(Schema.Finite),
  patience: Schema.optional(integer(1, maxResearchRounds)),
  stopOnExhaustion: Schema.optional(Schema.Boolean),
  evaluator: text(256),
  metric: text(64),
  direction,
  seed: integer(0, 2147483647),
  timeoutSeconds: integer(5, 1800),
  shareCache: Schema.Boolean,
  cacheFromRunId: text(64),
  guardMetric: text(64),
  guardDirection: direction,
  guardLimit: Schema.Finite,
});

export const researchSummary = Schema.Struct({
  id: Schema.String,
  config: researchConfig,
  status: Schema.Literals(["running", "paused", "failed", "completed", "stopped"]),
  phase: Schema.Literals(["baseline", "research", "review", "measure", "report"]),
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
  round: Schema.Int,
  threadId: Schema.String,
  reviewThreadId: Schema.String,
  implementerThreadId: Schema.optional(Schema.String),
  implementing: Schema.optional(Schema.Boolean),
  error: Schema.String,
  workerName: Schema.String,
  revision: Schema.String,
  cacheBytes: Schema.Int,
  stopReason: Schema.optional(text(32)),
  costUsd: Schema.optional(Schema.Finite),
  costIncomplete: Schema.optional(Schema.Boolean),
  tokens: Schema.optional(counter),
  evaluatorMs: Schema.optional(counter),
  agentMs: Schema.optional(counter),
  sourceCount: Schema.optional(counter),
  finishedAt: Schema.optional(counter),
});

export const researchMetrics = Schema.Record(Schema.String, Schema.Finite);
export const predictionLimit = 400;

export const researchTrial = Schema.Struct({
  items: Schema.optional(Schema.Array(researchItem)),
  workerId: Schema.optional(Schema.String),
  workerName: Schema.optional(Schema.String),
  artifacts: Schema.optional(researchAssets),
  transferredBytes: Schema.optional(counter),
  reusedBytes: Schema.optional(counter),
  index: roundIndex,
  parentIndex: Schema.optional(roundIndex),
  strategy: Schema.optional(text(64)),
  review: Schema.optional(Schema.String),
  pruned: Schema.optional(Schema.Boolean),
  files: Schema.optional(
    Schema.Array(Schema.Struct({ path: text(256), content: text(65536) })).check(Schema.isMaxLength(32)),
  ),
  samples: Schema.optional(
    Schema.Array(
      Schema.Struct({
        stage: text(40),
        repetition: counter,
        seed: counter,
        metrics: researchMetrics,
        durationMs: counter,
      }),
    ).check(Schema.isMaxLength(112)),
  ),
  marked: Schema.optional(Schema.Boolean),
  sourceCount: Schema.optional(counter),
  brief: Schema.optional(Schema.Boolean),
  hypothesis: Schema.String,
  prediction: Schema.optional(text(predictionLimit)),
  falsification: Schema.optional(text(predictionLimit)),
  analysis: Schema.String,
  sources: Schema.Array(Schema.String),
  candidateJson: Schema.String,
  metrics: researchMetrics,
  evidence: Schema.String,
  decision: Schema.Literals([
    "baseline",
    "improved",
    "qualified",
    "rejected",
    "guardrail",
    "supported",
    "contradicted",
    "uncertain",
    "pending",
  ]),
  durationMs: Schema.Int,
});

export const researchRun = Schema.Struct({
  ...researchSummary.fields,
  infrastructure: Schema.optional(researchInfrastructure),
  trials: Schema.Array(researchTrial),
  memoryQuery: Schema.optional(text(120)),
  scenarioSummary: Schema.optional(text(4000)),
  queuedHypotheses: Schema.optional(Schema.Array(text(1000)).check(Schema.isMaxLength(32))),
  syncRevision: Schema.optional(counter),
  report: Schema.String,
});

export type ResearchConfig = typeof researchConfig.Type;

export function researchPermission(config: ResearchConfig) {
  return config.permissionMode ?? PermissionMode.ASK;
}

export type ResearchSummary = typeof researchSummary.Type;

export type ResearchTrial = typeof researchTrial.Type;

export type ResearchRun = typeof researchRun.Type;

export const parseResearchConfig = Schema.decodeSync(Schema.fromJsonString(researchConfig));
export const parseResearchRun = Schema.decodeSync(Schema.fromJsonString(researchRun));
export const parseResearchTrial = Schema.decodeSync(Schema.fromJsonString(researchTrial));
export const parseResearchTrials = Schema.decodeSync(Schema.fromJsonString(Schema.Array(researchTrial)));
export const parseResearchList = Schema.decodeSync(Schema.fromJsonString(Schema.Array(researchSummary)));

export const parseResearchHistory = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      runs: Schema.Array(researchSummary),
      next: text(128),
    }),
  ),
);

export const parseResearchDelta = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      revision: counter,
      more: Schema.Boolean,
      run: Schema.optional(researchRun),
    }),
  ),
);

export const parseResearchParameters = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]))),
);

export function researchParameters(json: string): readonly { name: string; value: string }[] {
  if (!json) return [];

  return Object.entries(parseResearchParameters(json)).map(([name, value]) => ({ name, value: String(value) }));
}

export function meetsLimit(config: ResearchConfig, metrics: ResearchTrial["metrics"]) {
  const { guardMetric, guardLimit, guardDirection } = config;

  if (
    config.guards?.some(({ metric, direction, limit }) => {
      const value = metrics[metric];

      return (
        !Object.hasOwn(metrics, metric) || value === undefined || (direction === "max" ? value < limit : value > limit)
      );
    })
  )
    return false;

  if (!guardMetric) return true;
  const value = metrics[guardMetric];

  return (
    Object.hasOwn(metrics, guardMetric) &&
    value !== undefined &&
    (guardDirection === "max" ? value >= guardLimit : value <= guardLimit)
  );
}

export function bestMeasurement({ config, trials }: ResearchRun) {
  return trials.findLast(
    (trial) =>
      !trial.pruned &&
      Object.hasOwn(trial.metrics, config.metric) &&
      (trial.decision === "improved" ||
        trial.decision === "qualified" ||
        (trial.decision === "baseline" && meetsLimit(config, trial.metrics))),
  );
}

export const parseResearchExport = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      trials: Schema.Array(researchTrial),
      parents: Schema.Array(researchTrial),
    }),
  ),
);

export const researchPlanReply = Schema.Struct({
  threadId: Schema.String,
  status: Schema.Literals(["running", "ready", "failed"]),
  message: Schema.String,
  suggestedReply: Schema.optional(text(researchTextLimit)),
  config: Schema.optional(researchConfig),
});

export type ResearchPlanReply = typeof researchPlanReply.Type;

export const parseResearchPlanReply = Schema.decodeSync(Schema.fromJsonString(researchPlanReply));
export const researchTemplate = Schema.Struct({ id: Schema.String, name: text(120), config: researchConfig });

export type ResearchTemplate = typeof researchTemplate.Type;

export const parseResearchTemplates = Schema.decodeSync(Schema.fromJsonString(Schema.Array(researchTemplate)));

export const parseResearchValidation = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ config: researchConfig, revision: Schema.String, summary: Schema.String })),
);

export function validResearchPath(path: string) {
  return (
    path.length <= 256 &&
    copySafePath(path) &&
    /^[a-zA-Z0-9._/-]+$/.test(path) &&
    !/(?:^|\/)(?:\.git|git~\d+)(?:\/|$)/i.test(path)
  );
}

function withinPath(path: string, root: string) {
  return path === root || path.startsWith(root + "/");
}

export function allowedResearchFile(
  path: string,
  mutable: readonly string[],
  protectedPaths: readonly string[],
  evaluator: string,
) {
  if (!validResearchPath(path) || !mutable.some((root) => validResearchPath(root) && withinPath(path, root)))
    return false;
  const normalized = path.toLowerCase();

  return ![evaluator, ...protectedPaths].some(
    (root) => withinPath(normalized, root.toLowerCase()) || withinPath(root.toLowerCase(), normalized),
  );
}

export function advancedResearch(config: ResearchConfig) {
  return !!(
    (config.autoAgents && config.mode === "measure") ||
    config.fleet ||
    config.scenarioPath ||
    config.validatedRevision ||
    config.mutablePaths?.length ||
    config.protectedPaths?.length ||
    config.containerImage ||
    config.evaluatorArgs?.length ||
    config.stages?.length ||
    (config.repetitions ?? 1) > 1 ||
    config.fromRunId
  );
}
