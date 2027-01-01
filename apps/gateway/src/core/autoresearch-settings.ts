import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  advancedResearch,
  documentTarget,
  allowedResearchFile,
  parseResearchConfig,
  researchPermission,
  validResearchPath,
  type ResearchConfig,
} from "@canopy/domain/autoresearch";
import { Schema } from "effect";
import { researchTrials } from "../store/autoresearch-trials.ts";
import { resolveAgents, verifyAgents } from "./autoresearch-agents.ts";
import { validateFleet, checkFleet } from "./autoresearch-fleet.ts";
import { candidateInput } from "./autoresearch-answer.ts";
import { preflight } from "./autoresearch-evaluation.ts";
import { metricName } from "./autoresearch-results.ts";
import { validateScenario } from "./autoresearch-scenario.ts";
import { initialState, researchStep } from "./autoresearch-state.ts";
import { researchTarget, requireResearchPlacement } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckModel } from "./core-models.ts";
import { coreCheckProvider } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const script = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(?:py|js|ts)$/;
const commit = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;

function checkMeasurement(config: ResearchConfig) {
  if (!script.test(config.evaluator) || !validResearchPath(config.evaluator))
    throw new InvalidError("Choose a committed .py, .js or .ts evaluator in this project.");

  const goals = [config.metric, ...(config.objectives ?? []).map((g) => g.metric)];
  const limits = [...(config.guards ?? [])];

  if (config.guardMetric)
    limits.push({ metric: config.guardMetric, direction: config.guardDirection, limit: config.guardLimit });

  if (![...goals, ...limits.map((g) => g.metric)].every((name) => metricName.test(name)))
    throw new InvalidError("Start each metric name with a letter. Use letters, digits, underscores, dots or hyphens.");

  if (
    new Set(goals).size !== goals.length ||
    new Set(limits.map((g) => g.metric + " " + g.direction)).size !== limits.length
  )
    throw new InvalidError("List each objective and each upper or lower limit once.");

  if (
    limits.some(
      (a) =>
        a.direction === "min" &&
        limits.some((b) => a.metric === b.metric && b.direction === "max" && a.limit < b.limit),
    )
  )
    throw new InvalidError("Keep the upper limit at or above the lower limit for each metric.");

  if (config.cacheFromRunId && (!config.shareCache || !uuid(config.cacheFromRunId)))
    throw new InvalidError("Choose a saved cache or clear the cache selection.");

  if (
    (config.fromRunId !== undefined || config.fromIndex !== undefined) &&
    (!config.fromRunId || !uuid(config.fromRunId) || config.fromIndex === undefined || config.cacheFromRunId)
  )
    throw new InvalidError("Choose the original round and clear the saved cache selection.");

  if (config.validatedRevision !== undefined && !commit.test(config.validatedRevision))
    throw new InvalidError("Validate this experiment again to select the commit.");

  if (config.mutablePaths?.length && !config.containerImage)
    throw new InvalidError("Choose a Docker image to test code changes.");
  const paths = [...(config.mutablePaths ?? []), ...(config.protectedPaths ?? [])];

  if (!paths.every(validResearchPath) || new Set(paths.map((p) => p.toLowerCase())).size !== paths.length)
    throw new InvalidError("Use distinct relative paths for editable and protected files.");

  if (config.mutablePaths?.some((path) => path.toLowerCase() === config.evaluator.toLowerCase()))
    throw new InvalidError("Remove the evaluator from the files the agent can change.");

  if (config.evaluatorArgs?.some((arg) => !arg || /[\r\n\0]/.test(arg)))
    throw new InvalidError("Enter one evaluator argument per line.");
  const names = new Set(["full"]);
  let ratio = 0;

  for (const stage of config.stages ?? []) {
    if (!metricName.test(stage.name) || names.has(stage.name) || stage.ratio <= ratio)
      throw new InvalidError(
        "Use distinct names and increasing fractions for screening stages. Canopy adds the full stage.",
      );
    names.add(stage.name);
    ratio = stage.ratio;
  }

  const key = config.sweep?.parameter;

  if (
    config.sweep &&
    (!key ||
      !metricName.test(key) ||
      key.split(".").some((part) => ["__proto__", "constructor", "prototype"].includes(part)))
  )
    throw new InvalidError("Choose a valid parameter name for the sweep.");
}

function nativeOptions(c: ResearchConfig) {
  return (
    c.fleet ||
    c.evaluator ||
    c.guardMetric ||
    c.shareCache ||
    c.cacheFromRunId ||
    c.directed ||
    c.implementerModel ||
    c.implementerEffort ||
    c.mutablePaths?.length ||
    c.protectedPaths?.length ||
    c.containerImage ||
    c.evaluatorArgs?.length ||
    c.validatedRevision ||
    c.guards?.length ||
    c.objectives?.length ||
    c.repetitions ||
    c.stages?.length ||
    c.sweep ||
    c.minimumDelta !== undefined ||
    c.fromIndex !== undefined ||
    c.fromRunId ||
    c.patience !== undefined ||
    c.target !== undefined
  );
}

export function readConfig(json: string) {
  let config: ResearchConfig;

  try {
    if (Buffer.byteLength(json) > 64 * 1024) throw new Error();
    config = parseResearchConfig(json);
  } catch {
    throw new InvalidError("Check the research settings, round limit, stage fractions and repetitions.");
  }

  if (!config.question.trim()) throw new InvalidError("Enter a research question.");

  if (!config.model.trim()) throw new InvalidError("Choose an agent and model.");

  if (config.scenarioPath !== undefined) {
    if (
      config.mode !== "measure" ||
      !validResearchPath(config.scenarioPath) ||
      !config.scenarioPath.toLowerCase().endsWith(".json")
    )
      throw new InvalidError("Choose a version 2 scenario file inside the project.");

    if (
      config.permissionMode !== undefined ||
      config.autoAgents ||
      config.assignments ||
      nativeOptions(config) ||
      config.maxMinutes ||
      config.budgetUsd ||
      config.stopOnExhaustion ||
      config.strategy ||
      config.instructions ||
      config.effort ||
      config.reviewerModel ||
      config.reviewerEffort
    )
      throw new InvalidError("Set the evaluator, agents and limits in the scenario file.");

    return config;
  }

  if (config.scenarioDigest) throw new InvalidError("Validate the setup again after changing the research method.");

  if (config.mode === "sources") {
    if (/^Deliverables v1:/i.test(config.instructions?.trim() ?? "") && !documentTarget(config))
      throw new InvalidError(
        "Invalid collection target. Use “Deliverables v1: 100 / 90%” or “Deliverables v1: 100” on the first line.",
      );

    if (config.patience !== undefined || config.target !== undefined)
      throw new InvalidError("Choose an experiment to set a metric target or stop after rounds without improvement.");

    if (config.shareCache || config.cacheFromRunId)
      throw new InvalidError("Turn off the evaluator cache for source research.");

    if (nativeOptions(config) || config.metric)
      throw new InvalidError("Remove experiment options from source research.");

    return config;
  }

  if (config.reviewerModel || config.reviewerEffort) throw new InvalidError("Choose Web sources to use a reviewer.");

  if (!config.directed && (config.implementerModel || config.implementerEffort))
    throw new InvalidError("Enable a separate implementer to choose its model.");
  checkMeasurement(config);

  if (config.fleet) checkFleet(config);

  return config;
}

async function previousResult(core: GatewayCore, config: ResearchConfig) {
  const previousId = config.fromRunId || config.cacheFromRunId;
  const empty = new Uint8Array();

  if (!previousId) return { revision: config.validatedRevision ?? "", cache: empty };
  const { row, state } = await researchStep(core, previousId);
  const { config: previous, revision } = state.run;

  if (
    !revision ||
    (config.validatedRevision && config.validatedRevision !== revision) ||
    previous.scenarioPath ||
    previous.projectId !== config.projectId ||
    previous.evaluator !== config.evaluator
  )
    throw new InvalidError("Choose a round or cache from the same project, evaluator and commit.");

  if (config.fromIndex === undefined) {
    if (
      previous.seed !== config.seed ||
      !row.cache.length ||
      previous.containerImage !== config.containerImage ||
      JSON.stringify(previous.evaluatorArgs ?? []) !== JSON.stringify(config.evaluatorArgs ?? [])
    )
      throw new InvalidError("Choose a cache from the same project, evaluator, arguments, image and seed.");

    return { revision, cache: row.cache };
  }

  const { actions, options } = core[coreState];
  const [origin] = await actions.run(researchTrials(options.userId, previousId, [config.fromIndex]));

  if (!origin || origin.decision === "pending")
    throw new InvalidError("Choose a completed round to start this experiment.");

  if (
    origin.files?.some(
      (file) =>
        !allowedResearchFile(file.path, config.mutablePaths ?? [], config.protectedPaths ?? [], config.evaluator),
    )
  )
    throw new InvalidError("The selected round changes a file outside the new experiment’s editable files.");

  try {
    candidateInput(undefined, origin.candidateJson);
  } catch {
    throw new InvalidError("The saved parameters are invalid. Choose another round.");
  }

  return { origin, revision, cache: empty };
}

export async function prepareResearch(core: GatewayCore, id: string, config: ResearchConfig) {
  await requireThreadModule(core);
  const { name, ...target } = await researchTarget(core, config);
  const { provider, profileId, workspaceId, projectId, model, effort = "" } = config;
  await coreCheckProvider(
    core,
    create(ui.CreateThreadRequestSchema, {
      projectId,
      workspaceId,
      provider,
      providerProfileId: profileId,
      permissionMode: researchPermission(config),
    }),
  );
  const scope = { provider, profileId, workspaceId };
  await coreCheckModel(core, scope, model, effort);

  if (config.autoAgents || config.assignments) await verifyAgents(core, config);
  else if (config.directed)
    await coreCheckModel(core, scope, config.implementerModel || model, config.implementerEffort || effort);
  else if (config.mode === "sources" && (config.reviewerModel || config.reviewerEffort))
    await coreCheckModel(core, scope, config.reviewerModel || model, config.reviewerEffort || effort);
  const { origin, revision, cache } = await previousResult(core, config);
  const initial = initialState(id, config, target, name, revision, cache.length);
  const state = { ...initial, origin };
  await requireResearchPlacement(core, state);

  return { state, cache };
}

export function requireValidated(config: ResearchConfig) {
  if (config.scenarioPath) {
    if (!config.scenarioDigest || !/^[a-f0-9]{64}$/.test(config.scenarioDigest) || !metricName.test(config.metric))
      throw new InvalidError("Validate the scenario file before starting.");
  } else if (advancedResearch(config) && !config.validatedRevision)
    throw new InvalidError("Validate the experiment before starting.");
}

export async function validateResearch(core: GatewayCore, draft: ResearchConfig) {
  const config = draft.autoAgents ? await resolveAgents(core, draft) : draft;
  const { state } = await prepareResearch(core, Bun.randomUUIDv7(), config);

  if (config.scenarioPath) return validateScenario(core, state);
  const { workerName } = state.run;
  const target = documentTarget(config);

  if (config.mode === "sources")
    return {
      config,
      revision: "",
      summary:
        "The researcher and reviewer can use " +
        workerName +
        ". Each hypothesis goes to a separate review thread." +
        (target
          ? ` The reviewer will check each item. The minimum count is ${target.count.toLocaleString("en-US")}.` +
            (target.percent ? ` At least ${target.percent}% must pass individual review.` : "")
          : ""),
    };
  const revision = await preflight(core, state);

  const fleet = config.fleet ? await validateFleet(core, state, revision) : undefined;
  const calls = ((config.stages?.length ?? 0) + 1) * (config.repetitions ?? 1);

  const checks = [
    "Checked " + config.evaluator + " at commit " + revision.slice(0, 12) + " on " + workerName + ".",
    config.fromIndex !== undefined &&
      "The baseline will repeat " + (config.fromIndex ? "round " + config.fromIndex : "the original baseline") + ".",
    (config.direction === "min" ? "Minimize " : "Maximize ") + config.metric + ".",
    calls === 1 ? "One evaluator call per trial." : "Up to " + calls + " evaluator calls per trial.",
    fleet?.summary,
    "Validation did not run the evaluator.",
  ];

  return {
    config: { ...config, ...(fleet && { fleet: fleet.config }), validatedRevision: revision },
    revision,
    summary: checks.filter(Boolean).join(" "),
  };
}
