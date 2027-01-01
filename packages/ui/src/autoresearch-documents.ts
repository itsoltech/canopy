import {
  documentProgress,
  documentTarget,
  recordDocuments,
  type DocumentEntry,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { followUps, reportHeader, trialNotes } from "./autoresearch-report.ts";
import { outcome, type runSettings } from "./autoresearch.ts";

function label(text: string) {
  return text.replace(/\s+/g, " ").replace(/[\\`*_[\]<>|]/g, "\\$&");
}

function itemPath(round: number, position: number) {
  return `items/${round}-${position + 1}.md`;
}

// Only the index, unique URLs and current item metadata span export pages.
// Generate all paths here, never from model text or user-controlled filenames.
export function documentFiles(run: ResearchRun, settings: ReturnType<typeof runSettings>) {
  const tree = followUps(run);
  const target = documentTarget(run.config);
  const entries = new Map<string, DocumentEntry>();
  const sources = new Set<string>();
  const rounds: string[] = [];

  function* round(trial: ResearchTrial) {
    const { analysis, index, items } = trial;
    const material = `materials/${index}.md`;
    const review = `reviews/${index}.md`;
    const links = trial.sources.map((url, i) => `${i + 1}. <${url}>`).join("\n");

    for (const url of trial.sources) sources.add(url);

    rounds.push(
      `- [Round ${index}](${material}) · [${outcome(run, trial).label}](${review}) · ${label(trial.hypothesis)}`,
    );

    yield {
      path: material,
      content: [`# Round ${index} · [Review and evidence](../${review})`, analysis, links && "## Sources\n\n" + links]
        .filter(Boolean)
        .join("\n\n"),
    };
    yield {
      path: review,
      content: trialNotes({ ...trial, analysis: "" }, run, undefined, tree.get(index) ?? []),
    };

    if (!target || !items) return;
    recordDocuments(entries, index, items);

    for (const [position, item] of items.entries()) {
      const source = trial.sources[item.source - 1];
      const checked = item.checked && trial.sources[item.checked - 1];

      yield {
        path: itemPath(index, position),
        content: [
          analysis.slice(item.start, item.end).trim(),
          "---",
          `Round ${index} · ${item.status} · [Review](../${review}) · [All references](../${material})`,
          source && `Primary source · <${source}>`,
          checked && `Reviewer source · <${checked}>`,
          "See [the index](../README.md) for the current version and duplicate checks.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      };
    }
  }

  function* index() {
    const lines = [
      reportHeader(
        { ...run, report: "" },
        settings.filter((setting) => !setting.markdown),
      ),
      run.report ? "[Report](report.md)" : "No final report. The saved rounds below may be incomplete.",
      run.config.instructions && "## Research instructions\n\n" + run.config.instructions,
    ];

    if (target) {
      const { current, summary } = documentProgress(entries.values(), target);
      lines.push(
        "## Current items",
        summary,
        "Each ID links to its latest version. Earlier versions remain in the round materials. Reviewers assess meaning. Canopy also excludes duplicates with the same title or body.",
      );
      lines.push(
        current
          .map(
            (item) =>
              `- [${label(item.id)} · ${label(item.title)}](${itemPath(item.round, item.position)}) · [${item.status}](reviews/${item.round}.md)`,
          )
          .join("\n"),
      );
    }

    lines.push(
      "## Materials and reviews",
      "Each verdict below applies to the round as a whole. Open the review for limitations and corrections.",
      rounds.join("\n"),
    );

    if (sources.size) {
      lines.push(
        `[Distinct sources (${sources.size})](sources.md) · Citation numbers refer to the list in each round.`,
      );
      yield { path: "sources.md", content: "# Sources\n\n" + Array.from(sources, (url) => `- <${url}>`).join("\n") };
    }

    yield { path: "README.md", content: lines.filter(Boolean).join("\n\n") };
  }

  return { round, index };
}
