import { bestMeasurement, type ResearchRun, type ResearchTrial } from "@canopy/domain/autoresearch";
import { earlierFindings, type ResearchPeriod } from "../store/autoresearch-memory.ts";
import { searchLimit } from "./autoresearch-answer.ts";
import {
  detailedTrials,
  earlierMemoryBudget,
  preview,
  settings,
  sourceExamples,
  trialTitle,
} from "./autoresearch-prompts.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

function periodSummary(mode: ResearchRun["config"]["mode"], period: ResearchPeriod) {
  const { first, last, improved, qualified, rejected, guardrail, supported, contradicted, uncertain } = period;
  const { example, negative, unexplored } = period;

  return [
    first === last ? `Trial ${first}` : `Trials ${first}–${last}`,
    mode === "measure"
      ? `${improved} improved, ${qualified} newly eligible, ${rejected} rejected, ${guardrail} outside limits`
      : `${supported} supported, ${contradicted} contradicted, ${uncertain} uncertain`,
    `example #${example}`,
    negative !== null &&
      (mode === "measure" ? `rejection or limit violation #${negative}` : `contradicted #${negative}`),
    unexplored !== null && `no follow-up on #${unexplored}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function exampleText(run: ResearchRun, trial: ResearchTrial, limit: number) {
  const title = [trialTitle(run, trial), trial.parentIndex !== undefined && `Parent ${trial.parentIndex}`]
    .filter(Boolean)
    .join(" · ");

  const available = limit - title.length - 20;
  const part = Math.max(1, Math.floor(available / 3));
  const hypothesis = preview(trial.hypothesis, Math.min(300, part));
  const evidence = preview(trial.evidence, Math.min(500, part));
  let text = [title, hypothesis, evidence && `Evidence · ${evidence}`].filter(Boolean).join("\n");

  const extras = [
    run.config.mode === "measure" && preview(settings(trial).join(", "), Math.min(500, part)),
    ...sourceExamples(trial),
    trial.prediction && `Prediction · ${preview(trial.prediction, part)}`,
    trial.falsification && `Falsification · ${preview(trial.falsification, part)}`,
    trial.analysis && `Analysis · ${preview(trial.analysis, 400)}`,
  ];

  for (const extra of extras) {
    if (extra && text.length + extra.length + 1 <= limit) text += "\n" + extra;
  }

  return text;
}

export async function researchMemory(core: GatewayCore, { run }: ResearchState): Promise<string> {
  const query = run.memoryQuery ?? "";

  // The reviewer gets the complete proposal and its parent directly. Keep the independent review separate.
  if ((run.phase !== "research" && run.phase !== "report") || (run.round <= 10 && !query)) return "";
  const { actions, options } = core[coreState];
  const best = bestMeasurement(run);
  const recent = run.trials.at(-1);
  const detailed = new Set(detailedTrials(run).map(({ index }) => index));

  const parents = [recent?.parentIndex, best?.parentIndex].filter(
    (idx): idx is number => idx !== undefined && idx > 0 && !detailed.has(idx),
  );

  const { history, matches, trials } = await actions.run(
    earlierFindings(options.userId, run.id, run.round, query, parents),
  );

  const lines: string[] = [];

  if (history.length) {
    lines.push(
      run.config.mode === "measure"
        ? "Earlier periods · Each example shows the latest improvement or first eligible result when available."
        : "Earlier periods · Each example shows the latest supported claim when available.",
    );

    for (const period of history) lines.push(periodSummary(run.config.mode, period));
  }

  const priority = new Set(parents);

  if (query) {
    lines.push(`Search results for “${preview(query, searchLimit)}”`);

    for (const { idx, excerpt } of matches) {
      priority.add(idx);
      lines.push(`#${idx} ${preview(excerpt, 280)}`.trim());
    }

    if (!matches.length) lines.push("No earlier match.");
  }

  // A trial may represent several categories. Show it once and reserve extra detail
  // for requested results and the parents of the latest trial and the global leader.
  const examples = trials.filter(({ index }) => priority.has(index) || !detailed.has(index));
  const summary = lines.join("\n");

  if (!examples.length) return summary;
  const budget = earlierMemoryBudget - summary.length - examples.length * 2;
  const share = Math.floor(budget / (examples.length + priority.size));

  return [
    summary,
    ...examples.map((trial) => exampleText(run, trial, priority.has(trial.index) ? share * 2 : share)),
  ].join("\n\n");
}
