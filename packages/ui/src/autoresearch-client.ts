import {
  maxResearchRounds,
  parseResearchDelta,
  parseResearchExport,
  parseResearchHistory,
  parseResearchTrials,
  researchPageSize,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { documentFiles } from "./autoresearch-documents.ts";
import { followUps, reportHeader, trialNotes } from "./autoresearch-report.ts";
import type { runSettings } from "./autoresearch.ts";

export type ResearchRequest = (action: string, id: string, payload: string, signal?: AbortSignal) => Promise<string>;

export async function historyPage(request: ResearchRequest, before = "", signal?: AbortSignal) {
  return parseResearchHistory(await request("history", "", JSON.stringify({ before }), signal));
}

export async function loadTrials(
  request: ResearchRequest,
  id: string,
  indices: readonly number[],
  signal?: AbortSignal,
) {
  if (!indices.length) return [];

  return parseResearchTrials(await request("details", id, JSON.stringify({ indices: [...new Set(indices)] }), signal));
}

export async function markTrial(request: ResearchRequest, id: string, index: number, marked: boolean) {
  await request("mark", id, JSON.stringify({ index, marked }));
}

function merge(existing: ResearchRun["trials"], changes: ResearchTrial[]) {
  if (!changes.length) return existing;

  if (!existing.length) return changes;
  const merged: ResearchTrial[] = [];
  let i = 0;

  for (const trial of existing) {
    while (i < changes.length && changes[i]!.index < trial.index) merged.push(changes[i++]!);
    merged.push(changes[i]?.index === trial.index ? changes[i++]! : trial);
  }

  while (i < changes.length) merged.push(changes[i++]!);

  return merged;
}

// A fresh index can be divided into disjoint integer ranges. Sparse changes need
// the previous page's last index and stay sequential, even for an old cursor.
async function remainingTrials(
  request: ResearchRequest,
  id: string,
  revision: number,
  header: ResearchRun,
  changes: ResearchTrial[],
  signal?: AbortSignal,
) {
  const active = header.implementing || header.phase === "review" || header.phase === "measure";
  const pending = header.infrastructure?.pending ?? [];

  // Parallel measurements can finish out of order. Include the whole batch
  // beyond the completed rounds, even if some workers have already finished.
  const until = Math.min(
    maxResearchRounds,
    Math.max(
      header.round + Number(active),
      pending.length ? Math.max(...pending) + Number(!!header.implementing) : 0,
      header.config.fleet ? header.round + 8 : 0,
    ),
  );

  let after = changes.at(-1)?.index ?? -1;
  const invalid = () => new Error("The results changed. Refresh this run.");

  if (after < 0) throw invalid();

  async function range(start: number, end: number) {
    signal?.throwIfAborted();
    const payload = JSON.stringify({ revision, after: start, until: end });
    const page = parseResearchDelta(await request("sync", id, payload, signal));

    if (!page.run || page.revision < (header.syncRevision ?? 0) || (revision < 0 && page.more)) throw invalid();

    return { more: page.more, trials: page.run.trials };
  }

  while (after < until) {
    const batch = [];
    let end = after;

    do {
      const start = end;
      end = revision < 0 ? Math.min(until, start + researchPageSize) : until;
      batch.push(range(start, end));
    } while (end < until && batch.length < 4);

    const pages = await Promise.all(batch);
    signal?.throwIfAborted();

    for (const page of pages) {
      if (page.more && !page.trials.length) throw invalid();

      for (const trial of page.trials) {
        if (trial.index <= after || trial.index > end) throw invalid();
        changes.push(trial);
        after = trial.index;
      }
    }

    if (revision < 0) after = end;
    else if (!pages[0]?.more) return;
  }
}

// Publish only after every page succeeds. Retain the first revision so edits
// to previously read pages are delivered again on the next poll.
export async function syncRun(
  request: ResearchRequest,
  id: string,
  previous?: ResearchRun,
  signal?: AbortSignal,
): Promise<ResearchRun> {
  const base = previous?.id === id && previous.syncRevision !== undefined ? previous : undefined;
  const revision = base?.syncRevision ?? -1;
  signal?.throwIfAborted();
  const page = parseResearchDelta(await request("sync", id, JSON.stringify({ revision, after: -1 }), signal));
  signal?.throwIfAborted();

  if (!page.run) {
    if (base && page.revision === revision && !page.more) return base;
    throw new Error("Refresh this run to load the latest results.");
  }

  const header = { ...page.run, syncRevision: page.revision };
  const changes = [...page.run.trials];

  if (page.more) await remainingTrials(request, id, revision, header, changes, signal);

  return { ...header, trials: merge(base?.trials ?? [], changes) };
}

export async function* reportParts(
  request: ResearchRequest,
  run: ResearchRun,
  settings: ReturnType<typeof runSettings>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const tree = followUps(run);
  yield reportHeader(run, settings);

  for await (const page of exportPages(request, run, signal)) {
    const parts = page.map(({ trial, parent }) => trialNotes(trial, run, parent, tree.get(trial.index) ?? []));
    yield "\n" + parts.join("\n\n") + "\n";
  }
}

async function* exportPages(request: ResearchRequest, run: ResearchRun, signal?: AbortSignal) {
  const { trials } = run;
  const until = trials.at(-1)?.index ?? -1;
  let after = -1;
  let offset = 0;

  while (after < until) {
    signal?.throwIfAborted();
    const page = parseResearchExport(await request("export", run.id, JSON.stringify({ after, until }), signal));
    signal?.throwIfAborted();
    const parents = new Map(page.parents.map((t) => [t.index, t]));

    if (!page.trials.length) throw new Error("Couldn’t read all the rounds. Refresh the run and try again.");

    yield page.trials.map((trial) => {
      const record = trials[offset++];

      if (!record || record.index !== trial.index || record.decision !== trial.decision)
        throw new Error("The results changed. Export the report again.");
      const parent = trial.parentIndex === undefined ? undefined : parents.get(trial.parentIndex);
      after = trial.index;

      return { trial: { ...trial, marked: record.marked }, parent };
    });
  }

  if (offset !== trials.length) throw new Error("Couldn’t read all the rounds. Refresh the run and try again.");
}

export async function* researchDocuments(
  request: ResearchRequest,
  run: ResearchRun,
  settings: ReturnType<typeof runSettings>,
  signal?: AbortSignal,
) {
  if (run.config.mode !== "sources") throw new Error("Choose a Web sources run to export documents.");
  signal?.throwIfAborted();
  const files = documentFiles(run, settings);

  if (run.report) yield { path: "report.md", content: run.report };

  for await (const page of exportPages(request, run, signal)) {
    for (const { trial } of page) {
      signal?.throwIfAborted();
      yield* files.round(trial);
    }
  }

  signal?.throwIfAborted();
  yield* files.index();
}
