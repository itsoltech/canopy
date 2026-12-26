import {
  bestMeasurement,
  type ResearchAsset,
  type ResearchFleet,
  type ResearchNode,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { harnessName } from "@canopy/domain/harnesses";
import { humanizeEnum } from "@canopy/domain/humanize";
import { statusLook } from "@canopy/domain/status-look";
import { paretoTrials, researchFileSize } from "./autoresearch-plans.ts";
import {
  change,
  goal,
  missedLimit,
  observed,
  originLabel,
  originName,
  outcome,
  parameterChanges,
  requirement,
  roundLabel,
  score,
  stopLabel,
  type runSettings,
} from "./autoresearch.ts";

export function followUps(run: ResearchRun) {
  const tree = new Map<number, number[]>();

  for (const { index, parentIndex } of run.trials) {
    if (parentIndex === undefined) continue;
    const children = tree.get(parentIndex);

    if (children) children.push(index);
    else tree.set(parentIndex, [index]);
  }

  return tree;
}

function code(value: string) {
  // A parameter may itself contain a fenced block.
  const length = Math.max(2, ...(value.match(/`+/g) ?? []).map((part) => part.length));
  const fence = "`".repeat(length + 1);

  return `${fence}\n${value}\n${fence}`;
}

function inline(value: string) {
  return value.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>]/g, "\\$&");
}

function transfers({ transferredBytes, reusedBytes }: ResearchTrial | ResearchNode) {
  const amounts: string[] = [];

  if (transferredBytes !== undefined) amounts.push(researchFileSize(transferredBytes) + " transferred");

  if (reusedBytes !== undefined) amounts.push(researchFileSize(reusedBytes) + " reused");

  return amounts;
}

function savedFile({ path, bytes, digest }: ResearchAsset) {
  return `- \`${path}\` · ${bytes.toLocaleString()} B · SHA-256 \`${digest}\``;
}

function inputFiles(run: ResearchRun, fleet: ResearchFleet) {
  const files = new Map(fleet.dataPaths.map((path) => [path, `- \`${path}\``]));

  for (const file of fleet.inputs ?? []) files.set(file.path, savedFile(file));

  for (const { path, index, runId } of fleet.reuse ?? []) {
    const source = index === -1 ? "Inputs" : originName(run, index);
    const version = files.get(path) ?? `- \`${path}\``;
    files.set(path, `${version} · ${source} from run \`${runId}\``);
  }

  return [...files.values()];
}

function workerLine(run: ResearchRun, node: ResearchNode) {
  const kind = node.pool
    ? "Pool worker"
    : node.workspaceId === run.config.workspaceId
      ? "Primary worker"
      : "Project worker";

  const values = [kind, inline(node.name), humanizeEnum(node.status)];

  if (node.round !== undefined) values.push(originName(run, node.round));
  const completed = node.completed === 1 ? "1 trial completed" : node.completed.toLocaleString() + " trials completed";
  values.push(completed, ...transfers(node));

  if (node.costUsd !== undefined) values.push("$" + score(node.costUsd));

  return "- " + values.filter(Boolean).join(" · ");
}

function workerNotes(run: ResearchRun) {
  const {
    config: { fleet },
    infrastructure,
  } = run;

  const lines: string[] = [];

  if (!fleet && !infrastructure) return lines;
  lines.push("## Workers");

  if (fleet) {
    const { pool, parallelism, workspaceIds } = fleet;
    const count = 1 + workspaceIds.length + (pool?.count ?? 0);
    lines.push(`Planned workers · ${count}`, `Parallel trials · ${parallelism}`);

    if (pool) {
      const details = [
        "Worker pool",
        inline(pool.name || pool.poolId),
        pool.count === 1 ? "1 worker" : pool.count + " workers",
      ];

      if (pool.estimatedUsd !== undefined)
        details.push(pool.estimatedUsd ? "$" + score(pool.estimatedUsd) + " estimated" : "No hourly estimate");
      details.push("$" + score(pool.maxCostUsd) + " budget");
      lines.push(details.join(" · "));
    }
  }

  if (infrastructure?.message) lines.push(inline(infrastructure.message));

  if (infrastructure?.pending.length)
    lines.push("Pending · " + infrastructure.pending.map((index) => originName(run, index)).join(", "));

  if (infrastructure?.nodes.length) lines.push(infrastructure.nodes.map((node) => workerLine(run, node)).join("\n"));

  if (fleet) {
    const inputs = inputFiles(run, fleet);

    if (inputs.length) lines.push("## Input files", inputs.join("\n"));

    if (fleet.outputPaths.length)
      lines.push("## Requested output files", fleet.outputPaths.map((path) => `- \`${path}\``).join("\n"));
  }

  return lines;
}

export function trialNotes(
  trial: ResearchTrial,
  run: ResearchRun,
  parent: ResearchTrial | undefined,
  children: readonly number[],
) {
  const { config } = run;
  const verdict = outcome(run, trial).label;
  const notes = [`## ${originName(run, trial.index)}${verdict === "Baseline" ? "" : " · " + verdict}`];

  if (trial.marked) notes.push("Pinned");

  if (trial.index) {
    notes.push(trial.hypothesis);
    notes.push(originLabel(run, trial.parentIndex));
  }

  if (children.length) notes.push("Follow-up rounds · " + children.join(", "));

  if (trial.strategy) notes.push("Strategy · " + trial.strategy);

  const worker =
    trial.workerName ||
    (trial.workerId && run.infrastructure?.nodes.find((node) => node.workerId === trial.workerId)?.name) ||
    trial.workerId;

  const details = transfers(trial);

  if (worker) details.unshift("Worker", inline(worker));

  if (details.length) notes.push(details.join(" · "));

  if (trial.prediction) notes.push("### Prediction", trial.prediction);

  if (trial.falsification) notes.push("### What would disprove it", trial.falsification);
  const missed = missedLimit(config, trial);

  if (missed) notes.push("Outside limit · " + missed);

  const metrics = Object.entries(trial.metrics).map(([name, value]) => {
    const delta = trial.pruned || parent?.pruned ? "" : change(value, parent?.metrics[name]);

    return `- ${name} · ${score(value)}${delta && parent ? " (" + delta + " vs " + originName(run, parent.index) + ")" : ""}`;
  });

  if (metrics.length) {
    metrics.push(`- Duration · ${trial.durationMs.toLocaleString()} ms`);
    notes.push("### Measurements", metrics.join("\n"));
  }

  if (trial.artifacts?.length) notes.push("### Saved output files", trial.artifacts.map(savedFile).join("\n"));

  const values = parameterChanges(trial, parent);

  if (!values) notes.push("Could not read the parameters. Check the research thread.");
  else if (values.length) {
    notes.push("### Parameters");

    for (const { name, value, previous, changed } of values) {
      notes.push(`**${name}**`);

      if (changed && previous !== undefined) notes.push("Previous value", code(previous));
      notes.push(value === undefined ? "Removed" : code(value));
    }
  }

  if (trial.review) notes.push("### " + (config.scenarioPath ? "Review" : "Implementation"), trial.review);

  if (trial.samples?.length) {
    notes.push(
      "### Samples",
      trial.samples
        .map((s) => {
          const values = Object.entries(s.metrics).map(([name, value]) => name + " " + score(value));

          return "- " + [s.stage, "Seed " + s.seed, ...values, s.durationMs + " ms"].join(" · ");
        })
        .join("\n"),
    );
  }

  for (const file of trial.files ?? []) {
    const previous = parent?.files?.find((f) => f.path === file.path);

    if (previous?.content === file.content)
      notes.push("Inherited " + file.path + " from " + originName(run, parent?.index));
    else notes.push("### " + file.path, code(file.content));
  }

  if (trial.analysis) notes.push("### Analysis", trial.analysis);

  if (trial.evidence) notes.push("### Evidence", trial.evidence);

  if (trial.sources.length) notes.push("### Sources", trial.sources.map((url, i) => `${i + 1}. <${url}>`).join("\n"));

  return notes.join("\n\n");
}

export function reportHeader(run: ResearchRun, settings: ReturnType<typeof runSettings>) {
  const { config } = run;

  const lines = [
    "# Autoresearch",
    config.question,
    `${statusLook(run.status).label} · ${roundLabel(run)}`,
    settings.map(({ name, value }) => `- ${name} · ${value}`).join("\n"),
  ];

  if (stopLabel(run)) lines.push(stopLabel(run));

  if (run.error) lines.push(run.error);

  if (run.costUsd !== undefined)
    lines.push("Model cost · $" + score(run.costUsd) + (run.costIncomplete ? " (partial)" : ""));
  else if (run.costIncomplete) lines.push("Model cost unavailable");

  if (run.tokens !== undefined) lines.push("Tokens · " + run.tokens.toLocaleString());

  if (run.agentMs !== undefined) lines.push("Agent time · " + score(run.agentMs / 1000) + " s");

  if (run.evaluatorMs !== undefined) lines.push("Evaluator time · " + score(run.evaluatorMs / 1000) + " s");

  if (run.sourceCount !== undefined) lines.push("Distinct sources · " + run.sourceCount.toLocaleString());

  if (config.mode === "measure") {
    lines.push(goal(config));
    const leader = bestMeasurement(run);
    const raw = observed(run);
    lines.push(
      leader
        ? `Best eligible · ${originName(run, leader.index)} · ${score(leader.metrics[config.metric])}`
        : "No eligible result",
    );

    if (raw && raw !== leader)
      lines.push(`Best observed · ${originName(run, raw.index)} · ${score(raw.metrics[config.metric])}`);
  }

  if (config.guardMetric) lines.push(requirement(config));

  if (run.scenarioSummary) lines.push(run.scenarioSummary);
  const frontier = paretoTrials(run);

  if (frontier.length) lines.push("Pareto frontier · " + frontier.map((t) => originName(run, t.index)).join(", "));

  if (run.report) lines.push(run.report);

  if (config.autoAgents)
    lines.push(config.mode === "measure" ? "Implementer selection · Automatic" : "Reviewer selection · Automatic");

  if (config.assignments?.length) {
    const roles = config.assignments.map(({ role, provider, profileId, model, effort, reason }) => {
      const profile = profileId === "native" ? "Device login" : profileId;
      const parts = [humanizeEnum(role), harnessName(provider), profile, model, effort && effort + " effort", reason];

      return "- " + parts.flatMap((part) => (part ? [inline(part)] : [])).join(" · ");
    });

    lines.push("## Agent roles", roles.join("\n"));
  }

  lines.push(...workerNotes(run));

  return lines.join("\n\n") + "\n";
}
