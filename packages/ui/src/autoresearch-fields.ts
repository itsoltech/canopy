import {
  maxResearchRounds,
  validResearchPath,
  type ResearchAssetRef,
  type ResearchConfig,
} from "@canopy/domain/autoresearch";

function field<Key extends keyof ResearchConfig>(
  key: Key,
  label: string,
  hint: string,
  group: string,
  measureOnly = true,
  multiline = false,
) {
  return { key, label, hint, group, measureOnly, multiline };
}

export const planFields = [
  field(
    "instructions",
    "Research instructions",
    "Describe constraints, priorities and what counts as evidence.",
    "Method",
    false,
    true,
  ),
  field("effort", "Researcher effort", "Use an effort level supported by the model.", "Agent roles", false),
  field("reviewerModel", "Reviewer model", "Leave blank to use the researcher’s model.", "Agent roles", false),
  field("reviewerEffort", "Reviewer effort", "Leave blank to use the researcher’s effort.", "Agent roles", false),
  field(
    "implementerModel",
    "Implementer model",
    "Use a model on the same profile for the separate implementation step.",
    "Agent roles",
  ),
  field("implementerEffort", "Implementer effort", "Leave blank to use the researcher’s effort.", "Agent roles"),
  field(
    "mutablePaths",
    "Files the agent can change",
    "One relative file or folder per line, such as src/model.py. Requires a container image.",
    "Code changes",
    true,
    true,
  ),
  field(
    "protectedPaths",
    "Protected files",
    "One file or folder per line. The evaluator is always protected.",
    "Code changes",
    true,
    true,
  ),
  field(
    "containerImage",
    "Container image",
    "Use a Docker image available on the worker, such as python:3.12. The container runs offline.",
    "Code changes",
  ),
  field(
    "evaluatorArgs",
    "Evaluator arguments",
    "One literal argument per line. Leave out passwords and keys.",
    "Measurement",
    true,
    true,
  ),
  field("repetitions", "Repetitions", "Use 1 to 16 measurements per stage with consecutive seeds.", "Measurement"),
  field(
    "stages",
    "Screening stages",
    "One per line. Enter a name, a fraction of the full budget and an optional cutoff, such as quick 0.1 0.6. Use increasing fractions below 1.",
    "Measurement",
    true,
    true,
  ),
  field(
    "sweep",
    "Parameter sweep",
    "Enter a sequence such as depth = 2, 4, 8. The values repeat in order.",
    "Measurement",
  ),
  field(
    "minimumDelta",
    "Minimum improvement",
    "Enter the smallest absolute change that counts as an improvement.",
    "Ranking",
  ),
  field("guards", "Additional limits", "One per line, such as recall >= 0.92 or latency <= 40.", "Ranking", true, true),
  field(
    "objectives",
    "Other metrics to optimize",
    "One per line, such as latency min or recall max. Compare the trade-offs on the Pareto frontier.",
    "Ranking",
    true,
    true,
  ),
];

export function planValues(config?: ResearchConfig) {
  return {
    instructions: config?.instructions ?? "",
    effort: config?.effort ?? "",
    implementerModel: config?.implementerModel ?? "",
    implementerEffort: config?.implementerEffort ?? "",
    reviewerModel: config?.reviewerModel ?? "",
    reviewerEffort: config?.reviewerEffort ?? "",
    containerImage: config?.containerImage ?? "",
    mutablePaths: config?.mutablePaths?.join("\n") ?? "",
    protectedPaths: config?.protectedPaths?.join("\n") ?? "",
    evaluatorArgs: config?.evaluatorArgs?.join("\n") ?? "",
    repetitions: String(config?.repetitions ?? ""),
    minimumDelta: String(config?.minimumDelta ?? ""),
    guards:
      config?.guards?.map((g) => [g.metric, g.direction === "max" ? ">=" : "<=", g.limit].join(" ")).join("\n") ?? "",
    objectives: config?.objectives?.map((g) => g.metric + " " + g.direction).join("\n") ?? "",
    stages: config?.stages?.map((s) => [s.name, s.ratio, s.threshold].join(" ").trim()).join("\n") ?? "",
    sweep: config?.sweep ? config.sweep.parameter + " = " + config.sweep.values.join(", ") : "",
  };
}

function numeric(input: string, label: string) {
  input = input.replace(",", ".");
  const value = Number(input);

  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(input) || !Number.isFinite(value))
    throw new Error("Enter a number for " + label + ".");

  return value;
}

function lines(input: string) {
  return input
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function guard(line: string) {
  const match = /^([a-zA-Z][\w.-]*)\s*(<=|>=|≤|≥)\s*(\S+)$/.exec(line);

  if (!match) throw new Error("Write each limit like recall >= 0.92 or latency <= 40.");

  return {
    metric: match[1]!,
    direction: match[2] === ">=" || match[2] === "≥" ? "max" : "min",
    limit: numeric(match[3]!, "the limit"),
  } as const;
}

function objective(line: string) {
  const [metric, direction, extra] = line.split(/\s+/);

  if (!metric || extra || (direction !== "min" && direction !== "max"))
    throw new Error("Write each metric like latency min or recall max.");

  return { metric, direction } as const;
}

function stage(line: string) {
  const [name, ratio, cutoff, extra] = line.split(/\s+/);

  if (!name || !ratio || extra) throw new Error("Write each screening stage like quick 0.1 0.6.");

  return {
    name,
    ratio: numeric(ratio, "the stage fraction"),
    ...(cutoff && { threshold: numeric(cutoff, "the stage cutoff") }),
  };
}

function sweep(input: string) {
  const [name, values, extra] = input.split("=");

  if (!name?.trim() || !values || extra !== undefined)
    throw new Error("Write the parameter sweep like depth = 2, 4, 8.");

  return {
    parameter: name.trim(),
    values: values.split(",").map((value) => numeric(value.trim(), "each sweep value")),
  };
}

export function applyPlanValues(config: ResearchConfig, values: Readonly<Record<string, string>>): ResearchConfig {
  const base = { ...config };
  delete base.validatedRevision;
  delete base.scenarioDigest;

  for (const { key } of planFields) delete base[key];

  if (config.scenarioPath) return base;
  const text = (key: string) => values[key]?.trim() || undefined;
  const common = { ...base, effort: text("effort"), instructions: text("instructions") };

  if (config.mode === "sources")
    return { ...common, reviewerModel: text("reviewerModel"), reviewerEffort: text("reviewerEffort") };
  const repeats = text("repetitions");
  const delta = text("minimumDelta");
  const sequence = text("sweep");
  const list = (key: string) => (text(key) ? lines(values[key]!) : undefined);

  return {
    ...common,
    ...(config.directed && {
      implementerModel: text("implementerModel"),
      implementerEffort: text("implementerEffort"),
    }),
    mutablePaths: list("mutablePaths"),
    protectedPaths: list("protectedPaths"),
    containerImage: text("containerImage"),
    evaluatorArgs: list("evaluatorArgs"),
    guards: list("guards")?.map(guard),
    objectives: list("objectives")?.map(objective),
    stages: list("stages")?.map(stage),
    sweep: sequence ? sweep(sequence) : undefined,
    repetitions: repeats ? numeric(repeats, "repetitions") : undefined,
    minimumDelta: delta ? numeric(delta, "the minimum improvement") : undefined,
  };
}

export interface FleetFields {
  enabled: boolean;
  autoAgents: boolean;
  workspaceIds: string[];
  parallelism: string;
  dataPaths: string;
  outputPaths: string;
  reuse: ResearchAssetRef[];
  poolId: string;
  count: string;
  maxCostUsd: string;
}

export function fleetFields(): FleetFields {
  return {
    enabled: false,
    autoAgents: false,
    workspaceIds: [],
    parallelism: "1",
    dataPaths: "",
    outputPaths: "",
    reuse: [],
    poolId: "",
    count: "1",
    maxCostUsd: "",
  };
}

export function readFleet(config: ResearchConfig): FleetFields {
  const fields = fleetFields();

  if (config.scenarioPath !== undefined) return fields;
  fields.autoAgents = config.autoAgents ?? false;
  const { fleet } = config;

  if (config.mode === "sources" || !fleet) return fields;

  return {
    ...fields,
    enabled: true,
    workspaceIds: [...fleet.workspaceIds],
    parallelism: String(fleet.parallelism),
    dataPaths: fleet.dataPaths.join("\n"),
    outputPaths: fleet.outputPaths.join("\n"),
    reuse: fleet.reuse?.map((ref) => ({ ...ref })) ?? [],
    poolId: fleet.pool?.poolId ?? "",
    count: String(fleet.pool?.count ?? fields.count),
    maxCostUsd: String(fleet.pool?.maxCostUsd ?? ""),
  };
}

function poolPlan(fields: FleetFields) {
  if (!fields.poolId) return;

  if (!fields.poolId.trim() || fields.poolId.length > 128) throw new Error("Choose an available worker pool.");
  const count = Number(fields.count);

  if (!/^\d+$/.test(fields.count.trim()) || count < 1 || count > 7)
    throw new Error("Request 1 to 7 workers from the pool.");
  const maxCostUsd = numeric(fields.maxCostUsd.trim(), "the worker pool budget");

  if (maxCostUsd <= 0) throw new Error("Enter a worker pool budget above 0.");

  return { poolId: fields.poolId, count, maxCostUsd };
}

function checkPaths(paths: string[], kind: "input" | "output") {
  if (paths.length > 16) throw new Error(`Choose up to 16 ${kind} files.`);

  if (!paths.every(validResearchPath))
    throw new Error(`Enter one relative ${kind} file path per line, without spaces or wildcards.`);

  const names = paths.map((path) => path.toLowerCase());

  if (new Set(names).size !== names.length) throw new Error(`List each ${kind} file only once.`);

  if (names.some((name) => names.some((other) => other.startsWith(name + "/"))))
    throw new Error(`An ${kind} file also appears as a directory. Choose distinct file paths.`);
}

export function applyFleet(config: ResearchConfig, fields: FleetFields): ResearchConfig {
  // A new draft needs fresh model assignments, input versions and pool estimates.
  const base = { ...config };
  delete base.validatedRevision;
  delete base.scenarioDigest;
  delete base.assignments;
  delete base.fleet;
  delete base.autoAgents;

  if (config.scenarioPath !== undefined) return base;
  base.autoAgents = fields.autoAgents;

  if (fields.autoAgents) {
    delete base.implementerModel;
    delete base.implementerEffort;
    delete base.reviewerModel;
    delete base.reviewerEffort;

    if (config.mode === "measure") base.directed = true;
    else delete base.directed;
  }

  if (config.mode === "sources" || !fields.enabled) return base;
  const workspaceIds = [...fields.workspaceIds];
  const pool = poolPlan(fields);
  const workers = 1 + workspaceIds.length + (pool?.count ?? 0);

  if (workers > 8) throw new Error("Choose up to 8 workers in total, including the primary worker.");

  if (
    workspaceIds.some((id) => !id.trim() || id.length > 64) ||
    new Set([config.workspaceId, ...workspaceIds].map((id) => id.toLowerCase())).size !== workspaceIds.length + 1
  )
    throw new Error("Choose each workspace once. The primary worker already takes part.");
  const parallelism = Number(fields.parallelism);

  if (!/^\d+$/.test(fields.parallelism.trim()) || parallelism < 1 || parallelism > 8)
    throw new Error("Enter a whole number from 1 to 8 for parallel trials.");

  if (parallelism > workers)
    throw new Error("Parallel trials exceed the worker count. Add workers or reduce the number of parallel trials.");

  if (pool && pool.count > parallelism)
    throw new Error(
      "Pool workers exceed the number of parallel trials. Request fewer workers or increase parallel trials.",
    );

  if (pool && config.rounds > 0 && pool.count > config.rounds)
    throw new Error("Request no more pool workers than the number of rounds.");
  const dataPaths = lines(fields.dataPaths);
  const outputPaths = lines(fields.outputPaths);
  const reuse = fields.reuse.map(({ runId, index, path }) => ({ runId, index, path }));

  if (
    reuse.some(
      ({ runId, index }) =>
        !runId.trim() || runId.length > 64 || !Number.isInteger(index) || index < -1 || index > maxResearchRounds,
    )
  )
    throw new Error("The saved input selection is invalid. Choose the files again.");
  checkPaths([...dataPaths, ...reuse.map(({ path }) => path)], "input");
  checkPaths(outputPaths, "output");

  return {
    ...base,
    fleet: { workspaceIds, parallelism, dataPaths, outputPaths, ...(reuse.length && { reuse }), ...(pool && { pool }) },
  };
}
