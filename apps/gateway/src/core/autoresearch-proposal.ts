import {
  allowedResearchFile,
  researchStrategies,
  type ResearchConfig,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { candidateInput, type sections } from "./autoresearch-answer.ts";
import { InvalidError } from "./core-context.ts";

type Answer = ReturnType<typeof sections>;

const strategies = {
  auto: "Choose the strategy that best addresses the largest remaining uncertainty.",
  explore: "Test a different mechanism or a neglected branch. Explain what you would learn even if it fails.",
  exploit: "Build on the strongest eligible result. Isolate one small change that could improve it.",
  backtrack: "Return to an earlier parent and try a different path around a limitation of its descendants.",
  replicate:
    "Repeat a prior test independently. Keep its inputs unchanged except for any scheduled sweep value. Check reproducibility.",
  falsify: "Seek the strongest counterexample to a promising claim. Predict what would rule it out.",
  optimize: "Use the observed response to narrow the next parameter choice. Hold other factors constant.",
  ablate: "Remove one component or assumption from the parent and estimate its contribution.",
  merge:
    "Combine compatible findings from two branches. Name both, then describe what to bring into the chosen parent.",
  ensemble:
    "Combine complementary approaches and specify how to weigh their outputs. Compare against each approach alone.",
} satisfies Record<NonNullable<ResearchConfig["strategy"]>, string>;

export function strategyPrompt({ strategy = "auto" }: ResearchConfig) {
  const choice =
    strategy === "auto"
      ? `choose one of ${researchStrategies.filter((name) => name !== "auto").join(", ")}`
      : `write ${strategy}`;

  return `${strategies[strategy]} Under Strategy, ${choice}.`;
}

export function proposalStrategy(config: ResearchConfig, answer: Answer) {
  const choice = answer.optional("strategy", 32)?.toLowerCase();

  if (
    choice &&
    (!Object.hasOwn(strategies, choice) ||
      (config.strategy && config.strategy !== "auto" && choice !== config.strategy))
  )
    throw new InvalidError("Choose a strategy allowed by this run.");

  return choice ?? config.strategy;
}

export function sweepSetting({ config, round }: ResearchRun) {
  const { sweep } = config;

  if (!sweep) return;
  const value = sweep.values[round % sweep.values.length];

  if (value === undefined) throw new InvalidError("Choose a sweep value for this round.");

  return { parameter: sweep.parameter, value };
}

function proposalFiles(config: ResearchConfig, inherited: ResearchTrial["files"], changes: Answer["files"]) {
  if (!inherited?.length && !changes.length) return;
  const { mutablePaths = [], protectedPaths = [], evaluator } = config;
  const files = new Map<string, string>();

  // A proposal can replace an inherited file, but each set must be unambiguous on its own.
  for (const batch of [inherited ?? [], changes]) {
    const seen = new Set<string>();

    for (const { path, content } of batch) {
      if (
        seen.has(path) ||
        !allowedResearchFile(path, mutablePaths, protectedPaths, evaluator) ||
        !path.isWellFormed() ||
        !content.isWellFormed() ||
        content.includes("\0")
      )
        throw new InvalidError("Use one UTF-8 code block per permitted file.");
      seen.add(path);
      files.set(path, content);
    }
  }

  const paths: string[] = [];
  let bytes = 0;

  for (const [path, content] of files) {
    const key = path.toLowerCase();

    if (paths.some((name) => name === key || name.startsWith(key + "/") || key.startsWith(name + "/")))
      throw new InvalidError("Use distinct file paths.");
    paths.push(key);
    bytes += Buffer.byteLength(content);
  }

  if (files.size > 32 || bytes > 64 * 1024) throw new InvalidError("Keep the proposal within 32 files and 64 KiB.");

  return Array.from(files, ([path, content]) => ({ path, content }));
}

export function experimentProposal(run: ResearchRun, trial: ResearchTrial, answer: Answer): ResearchTrial {
  const sweep = sweepSetting(run);
  const input = answer.optional("parameters", 20000);
  const parameters = input && !/^none\.?$/i.test(input) ? input : undefined;
  const changed = parameters || answer.files.length;
  const replicate = trial.strategy === "replicate";

  if ((replicate && changed) || (!replicate && !changed && !sweep))
    throw new InvalidError("Check the proposed changes against the trial strategy.");

  const review = run.implementing
    ? (answer.optional("evidence", 6000) ?? answer.optional("analysis", 6000))
    : undefined;

  if (run.implementing && !input && !answer.files.length && !review)
    throw new InvalidError("Provide the implementation or describe the replication.");

  return {
    ...trial,
    review,
    files: proposalFiles(run.config, trial.files, answer.files),
    candidateJson: candidateInput(parameters, trial.candidateJson, sweep),
  };
}
