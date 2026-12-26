import { createHash } from "node:crypto";
import { closeSync, fstatSync, readSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { maxResearchRounds } from "@canopy/domain/autoresearch";
import { redactCredentials } from "@canopy/domain/failures";
import {
  isJsonArray,
  isJsonObject,
  isString,
  listOf,
  num,
  objectOf,
  parseObject,
  str,
  type JsonObject,
} from "@canopy/domain/json";
import { z } from "zod";
import { isWithin } from "../git/worktrees.ts";
import { openSource } from "../import/read.ts";
import { tokenSpans } from "../import/secret-matcher.ts";
import { CommandError } from "../runtime/host-types.ts";

export const configBytes = 2 * 1024 ** 2;
export const digestOf = (data: string) => createHash("sha256").update(data).digest("hex");
export const scenarioError = (detail: string) => new CommandError("AUTORESEARCH_SCENARIO", detail, false);

// Pin the descriptor below a canonical root. Never follow links, consume a pipe or read beyond the size check.
export function readScenarioFile(root: string, path: string, limit = configBytes) {
  const fd = openSource({ root, path });

  try {
    const stat = fstatSync(fd);

    if (stat.size > limit || stat.nlink !== 1) throw new Error("Invalid scenario file.");
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;

    while (offset < data.length) {
      const read = readSync(fd, data, offset, data.length - offset, offset);

      if (!read) break;
      offset += read;
    }

    if (offset !== stat.size) throw new Error("Scenario file changed.");

    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
}

export const metricName = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;

const header = z.object({
  version: z.literal(2),
  project: z.object({ sourceDir: z.string().min(1), copyIgnore: z.array(z.string()).optional() }),
  agent: z.object({}).optional(),
  evaluator: z.object({}),
  outputDir: z.string().min(1).optional(),
  metrics: z.object({
    primary: z.object({ name: z.string().regex(metricName), direction: z.enum(["minimize", "maximize"]) }),
  }),
  budget: z
    .object({
      maxExperiments: z.int().min(0).max(maxResearchRounds).optional(),
      maxWallTimeMinutes: z.number().min(0).optional(),
    })
    .optional(),
});

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export function scenarioInfo(config: JsonObject, digest: string) {
  const result = header.safeParse(config);

  if (!result.success) throw scenarioError("Choose a version 2 scenario with a project and a primary metric.");

  const {
    metrics: { primary },
    budget,
  } = result.data;

  const metric = primary.name;

  if (tokenSpans(metric).length || redactCredentials(metric) !== metric)
    throw scenarioError("Choose a primary metric name without credentials.");
  const direction = primary.direction === "minimize" ? "min" : "max";
  const rounds = budget?.maxExperiments ?? 0;
  const minutes = budget?.maxWallTimeMinutes ?? 480;
  const evaluator = objectOf(config["evaluator"]);
  const agent = objectOf(config["agent"]);
  const mode = objectOf(evaluator["runner"])["mode"] ?? "local";
  const orchestrator = objectOf(agent["orchestration"])["mode"];
  const stages = count(listOf(evaluator["stages"]).length || 1, "stage");
  const repetitions = count(num(evaluator["repetitions"]) || 1, "repetition");
  const guards = count(listOf(objectOf(config["metrics"])["guardrails"]).length, "guardrail");

  const summary = [
    `${direction === "min" ? "Minimize" : "Maximize"} ${metric}.`,
    rounds ? `Up to ${count(rounds, "experiment")}.` : "No experiment limit.",
    minutes ? `Up to ${count(minutes, "active minute")}.` : "No time limit.",
    mode === "local" && "Local evaluator.",
    mode === "docker" && "Container evaluator.",
    mode === "remote" && "Remote evaluator.",
    orchestrator === "directed" && "Directed research.",
    orchestrator === "adaptive" && "Adaptive research.",
    `The evaluator uses ${stages}, ${repetitions} and ${guards}.`,
  ]
    .filter(Boolean)
    .join(" ");

  return { digest, metric, direction, rounds, summary };
}

// Keep the runner's private copy outside the checkout. Resolve v2 paths exactly as if the copy
// still lived beside the selected file. Executables, arguments and all other policies stay intact.
export function privateScenario(source: string, config: JsonObject, job: string) {
  const base = dirname(source);
  const absolute = (value: string) => resolve(base, value);
  const project = objectOf(config["project"]);
  const sourceDir = absolute(str(project["sourceDir"]));
  const originalOutput = absolute(str(config["outputDir"]) || "runs");
  const copyIgnore = [...listOf(project["copyIgnore"])];

  if (isWithin(realpathSync(sourceDir), job))
    throw scenarioError("Keep the worker data directory outside the scenario source directory.");

  if (isWithin(sourceDir, originalOutput) && originalOutput !== sourceDir)
    copyIgnore.push(relative(sourceDir, originalOutput));

  const copy = { ...config, project: { ...project, sourceDir, copyIgnore }, outputDir: join(job, "runs") };
  const agent = { ...objectOf(config["agent"]) };
  const evaluator = { ...objectOf(config["evaluator"]) };
  const analysis = { ...objectOf(agent["analysis"]) };
  const mounts = analysis["readOnlyMounts"];

  if (isString(agent["modelsPath"])) agent["modelsPath"] = absolute(agent["modelsPath"]);

  if (isJsonArray(mounts))
    analysis["readOnlyMounts"] = mounts.map((mount) =>
      isJsonObject(mount) && isString(mount["source"]) ? { ...mount, source: absolute(mount["source"]) } : mount,
    );

  if (isJsonObject(agent["analysis"])) agent["analysis"] = analysis;

  const rebase = (parent: Record<string, JsonObject[string]>, field: string, key: string, fallback: string) => {
    const block = parent[field];

    if (isJsonObject(block)) parent[field] = { ...block, [key]: absolute(str(block[key]) || fallback) };
  };

  rebase(agent, "lab", "path", ".autoresearch/lab");
  rebase(evaluator, "cache", "path", ".autoresearch/cache");
  rebase(copy, "runtimeDependencies", "cachePath", ".autoresearch/dependencies");
  rebase(copy, "knowledge", "path", ".autoresearch/project-knowledge.json");

  return JSON.stringify({ ...copy, agent, evaluator });
}

export function scenarioSource(workspace: string, path: string, digest: string) {
  let text: string;

  try {
    text = readScenarioFile(workspace, join(workspace, path));
  } catch {
    throw scenarioError("Choose a regular JSON file in the project without links, up to 2 MiB.");
  }

  const actual = digestOf(text);

  if (digest && digest !== actual)
    throw scenarioError("The scenario changed. Validate it again before starting the run.");
  const config = parseObject(text);

  return { config, info: scenarioInfo(config, actual) };
}
