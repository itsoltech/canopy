import { type PermissionMode, Provider, type ui } from "@canopy/contracts";
import {
  maxResearchRounds,
  validResearchPath,
  type ResearchConfig,
  type ResearchSummary,
} from "@canopy/domain/autoresearch";
import {
  applyFleet,
  applyPlanValues,
  fleetFields,
  planValues,
  readFleet,
  type FleetFields,
} from "@canopy/ui/autoresearch-plans";
import { profileValue, type ModelChoice } from "../../models/catalog";

export type Agent = Pick<ModelChoice, "provider" | "profileId" | "model" | "key" | "name"> & { custom?: boolean };

export type NumericField =
  | "rounds"
  | "maxMinutes"
  | "budgetUsd"
  | "target"
  | "patience"
  | "seed"
  | "timeoutSeconds"
  | "guardLimit";

// Keep numbers editable, including an empty field and a partial decimal, until validation.
export type RunDraft = Pick<
  ResearchConfig,
  | "projectId"
  | "workspaceId"
  | "question"
  | "direction"
  | "evaluator"
  | "metric"
  | "guardDirection"
  | "guardMetric"
  | "stopOnExhaustion"
  | "shareCache"
  | "cacheFromRunId"
  | "strategy"
  | "directed"
> &
  Record<NumericField, string> & {
    mode: ResearchConfig["mode"] | "scenario";
    scenarioPath: string;
    trusted: boolean;
    advanced: Record<string, string>;
    fleet: FleetFields;
    branch?: { id: string; index: number; revision?: string };
    agent?: Agent;
    permissionOverride?: PermissionMode;
    guard: boolean;
    unlimited: boolean;
  };

export const initialDraft: RunDraft = {
  mode: "sources",
  permissionOverride: undefined,
  scenarioPath: "",
  trusted: false,
  advanced: planValues(),
  fleet: fleetFields(),
  question: "",
  projectId: "",
  workspaceId: "",
  rounds: "3",
  unlimited: false,
  maxMinutes: "",
  budgetUsd: "",
  target: "",
  patience: "",
  evaluator: "",
  metric: "",
  direction: "min",
  seed: "42",
  timeoutSeconds: "120",
  guard: false,
  guardMetric: "",
  guardDirection: "max",
  guardLimit: "0",
  shareCache: false,
  cacheFromRunId: "",
};

// Only editable fields survive restoration. Validation and consent belong to this draft.
export function restoreDraft(config: ResearchConfig, source?: RunDraft["branch"]): RunDraft {
  const {
    provider,
    model,
    projectId,
    workspaceId,
    question,
    strategy,
    direction,
    guardDirection,
    guardMetric,
    directed,
    evaluator,
    stopOnExhaustion,
  } = config;

  const profileId = profileValue(config.profileId);
  const scenario = !!config.scenarioPath;

  const branch =
    source ??
    (config.fromRunId && config.fromIndex !== undefined
      ? { id: config.fromRunId, index: config.fromIndex, revision: config.validatedRevision }
      : undefined);

  return {
    ...initialDraft,
    projectId,
    workspaceId,
    question,
    agent: model ? { provider, profileId, model, name: model, key: `${provider}:${profileId}:${model}` } : undefined,
    mode: scenario ? "scenario" : config.mode,
    scenarioPath: config.scenarioPath ?? "",
    metric: scenario ? "" : config.metric,
    direction,
    evaluator,
    guardDirection,
    guardMetric,
    guard: !!guardMetric,
    guardLimit: String(config.guardLimit),
    rounds: String(config.rounds || 3),
    unlimited: !scenario && config.rounds === 0,
    seed: String(config.seed),
    timeoutSeconds: String(config.timeoutSeconds),
    maxMinutes: String(config.maxMinutes ?? ""),
    budgetUsd: String(config.budgetUsd ?? ""),
    target: String(config.target ?? ""),
    patience: String(config.patience ?? ""),
    stopOnExhaustion,
    strategy,
    directed,
    shareCache: !branch && config.shareCache,
    cacheFromRunId: branch ? "" : config.cacheFromRunId,
    advanced: planValues(config),
    fleet: readFleet(config),
    branch,
  };
}

export function selectWorkspace(workspaceId: string) {
  return { workspaceId, agent: undefined, permissionOverride: undefined, cacheFromRunId: "" };
}

const script = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(?:py|js|ts)$/;
const metricName = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const metricHint = "Start with a letter. Use letters, digits, periods, underscores or hyphens.";
const maxSeed = 2_147_483_647;
const maxSeconds = 1_800;

function integer(raw: string, min: number, max: number) {
  const value = Number(raw);

  return /^\d+$/.test(raw.trim()) && value >= min && value <= max;
}

// Accept decimal commas from localized keyboards, including negative limits.
function limit(raw: string) {
  const value = raw.trim().replace(",", ".");

  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : NaN;
}

export function matchingCaches(
  runs: readonly ResearchSummary[],
  projectId: string,
  evaluator: string,
  seed: string,
  image: string,
  args: string,
) {
  if (!integer(seed, 0, maxSeed)) return [];

  const lines = args
    .split(/\r?\n/)
    .map((arg) => arg.trim())
    .filter(Boolean)
    .join("\n");

  return runs.filter(
    (run) =>
      run.cacheBytes > 0 &&
      run.revision &&
      run.config.projectId === projectId &&
      run.config.evaluator === evaluator.trim() &&
      (run.config.containerImage ?? "") === image.trim() &&
      (run.config.evaluatorArgs?.join("\n") ?? "") === lines &&
      run.config.seed === Number(seed),
  );
}

export interface Issue {
  field: keyof RunDraft;
  message: string;
}

// Changing or losing an earlier run must never silently switch the evaluator back to HEAD.
export function cacheIssue(draft: RunDraft, saved: ResearchSummary | undefined) {
  if (draft.shareCache && draft.cacheFromRunId && !saved)
    return "This cache no longer matches an available run. Choose another cache or start empty.";
}

function limits(draft: RunDraft):
  | Issue
  | {
      values: Pick<ResearchConfig, "rounds" | "maxMinutes" | "budgetUsd" | "target" | "patience" | "stopOnExhaustion">;
    } {
  const measured = draft.mode === "measure";
  const rounds = draft.unlimited ? 0 : Number(draft.rounds);
  const maxMinutes = draft.maxMinutes.trim() ? limit(draft.maxMinutes) : undefined;
  const budgetUsd = draft.budgetUsd.trim() ? limit(draft.budgetUsd) : undefined;
  const target = measured && draft.target.trim() ? limit(draft.target) : undefined;
  const patience = measured && draft.patience.trim() ? Number(draft.patience) : undefined;
  const whole = `Enter a whole number from 1 to ${maxResearchRounds.toLocaleString()}.`;

  if (!draft.unlimited && !integer(draft.rounds, 1, maxResearchRounds)) return { field: "rounds", message: whole };

  if (maxMinutes !== undefined && (!Number.isFinite(maxMinutes) || maxMinutes <= 0))
    return { field: "maxMinutes", message: "Enter a time greater than 0 or leave the field blank." };

  if (budgetUsd !== undefined && (!Number.isFinite(budgetUsd) || budgetUsd <= 0))
    return { field: "budgetUsd", message: "Enter a budget greater than 0 or leave the field blank." };

  if (target !== undefined && !Number.isFinite(target))
    return { field: "target", message: "Enter a number or leave the field blank." };

  if (patience !== undefined && !integer(draft.patience, 1, maxResearchRounds))
    return { field: "patience", message: whole };

  return { values: { rounds, maxMinutes, budgetUsd, target, patience, stopOnExhaustion: draft.stopOnExhaustion } };
}

function applyOptions(base: ResearchConfig, draft: RunDraft): Issue | { config: ResearchConfig } {
  let config: ResearchConfig;

  try {
    config = applyPlanValues(base, draft.advanced);
  } catch (error) {
    return { field: "advanced", message: error instanceof Error ? error.message : "Check the advanced options." };
  }

  try {
    return { config: applyFleet(config, draft.fleet) };
  } catch (error) {
    return { field: "fleet", message: error instanceof Error ? error.message : "Check the workers and files." };
  }
}

export function prepareRun(
  draft: RunDraft,
  placement: {
    project?: ui.Project;
    workspace?: ui.Workspace;
    workerIssue?: string;
    accessIssue?: string;
    modelIssue?: string;
    fleetIssue?: string;
  },
  saved: ResearchSummary | undefined,
  planning = false,
): Issue | { config: ResearchConfig } {
  const { agent, mode, projectId, workspaceId, direction, guardDirection } = draft;
  const measured = mode === "measure";
  const guard = measured && draft.guard;
  const shareCache = measured && draft.shareCache;
  const question = draft.question.trim();
  const evaluator = measured ? draft.evaluator.trim() : "";
  const metric = measured ? draft.metric.trim() : "";
  const guardMetric = guard ? draft.guardMetric.trim() : "";
  const guardLimit = guard ? limit(draft.guardLimit) : 0;
  const cacheError = cacheIssue(draft, saved);

  if (!placement.project) return { field: "projectId", message: "Choose a project." };

  if (!placement.workspace || placement.workerIssue)
    return { field: "workspaceId", message: placement.workerIssue || "Choose a worker." };

  if (!planning && placement.accessIssue) return { field: "workspaceId", message: placement.accessIssue };

  if (
    !agent ||
    agent.provider === Provider.UNSPECIFIED ||
    placement.modelIssue ||
    (!agent.custom && !agent.model.trim())
  )
    return { field: "agent", message: placement.modelIssue || "Choose an agent and model." };

  if (agent.custom && (!agent.model.trim() || /\s/.test(agent.model.trim())))
    return { field: "agent", message: "Enter a model ID without spaces." };

  if (!planning && !question) return { field: "question", message: "Enter a research question." };

  const placementConfig = {
    question,
    projectId,
    workspaceId,
    provider: agent.provider,
    profileId: agent.profileId,
    model: agent.model.trim(),
  } as const;

  if (mode === "scenario") {
    const scenarioPath = draft.scenarioPath.trim();

    if (!validResearchPath(scenarioPath) || !scenarioPath.toLowerCase().endsWith(".json"))
      return {
        field: "scenarioPath",
        message:
          "Enter the path to a .json file in this workspace. Use letters, digits, periods, underscores, slashes or hyphens.",
      };

    return {
      config: {
        ...placementConfig,
        mode: "measure",
        scenarioPath,
        rounds: 0,
        evaluator: "",
        metric: "",
        direction: "min",
        seed: 0,
        timeoutSeconds: 120,
        guardMetric: "",
        guardDirection: "max",
        guardLimit: 0,
        shareCache: false,
        cacheFromRunId: "",
      },
    };
  }

  if (measured && (!planning || evaluator) && !script.test(evaluator))
    return {
      field: "evaluator",
      message: "Enter a .py, .js or .ts path without spaces. Start each name with a letter, digit or underscore.",
    };

  if (measured && (!planning || metric) && !metricName.test(metric)) return { field: "metric", message: metricHint };

  if (measured && !integer(draft.seed, 0, maxSeed))
    return { field: "seed", message: `Enter a whole number from 0 to ${maxSeed.toLocaleString()}.` };

  if (measured && !integer(draft.timeoutSeconds, 5, maxSeconds))
    return { field: "timeoutSeconds", message: `Enter a whole number from 5 to ${maxSeconds.toLocaleString()}.` };

  if (guard && !metricName.test(guardMetric)) return { field: "guardMetric", message: metricHint };

  if (guard && !Number.isFinite(guardLimit)) return { field: "guardLimit", message: "Enter a number." };

  if (shareCache && cacheError) return { field: "cacheFromRunId", message: cacheError };

  if (measured && !planning && draft.fleet.enabled && placement.fleetIssue)
    return { field: "fleet", message: placement.fleetIssue };

  const conditions = limits(draft);

  if ("field" in conditions) return conditions;

  const base: ResearchConfig = {
    ...placementConfig,
    mode,
    ...conditions.values,
    strategy: draft.strategy,
    directed: measured ? draft.directed : undefined,
    fromRunId: draft.branch?.id,
    fromIndex: draft.branch?.index,
    evaluator,
    metric,
    direction,
    seed: measured ? Number(draft.seed) : 0,
    timeoutSeconds: measured ? Number(draft.timeoutSeconds) : 120,
    guardMetric,
    guardDirection,
    guardLimit,
    shareCache,
    cacheFromRunId: shareCache ? draft.cacheFromRunId : "",
  };

  return applyOptions(base, draft);
}
