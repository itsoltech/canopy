import { ui } from "@canopy/contracts";
import {
  maxResearchRounds,
  parseResearchDelta,
  type ResearchConfig,
  type ResearchRun,
} from "@canopy/domain/autoresearch";
import { isUuid } from "@canopy/domain/humanize";
import { historyPage, loadTrials, markTrial, syncRun, type ResearchRequest } from "@canopy/ui/autoresearch-client";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { queries, SharedRead } from "#lib/shared/queries.svelte.ts";
import { decode } from "#lib/shared/wire.ts";

export type Control = "pause" | "resume" | "stop";

type RunResult = ResearchRun | "missing" | "deleted";

/** The gateway supplies actionable rejections. Never surface decoding errors or request bodies. */
export function rejection(cause: Error) {
  if (cause instanceof HttpError && cause.status < 500 && !/\bjson\b|[{}]/i.test(cause.message)) return cause.message;
}

// The gateway distinguishes a missing run from other invalid selections in the public error message.
export function missingRun(cause: Error) {
  return /^(?:Research )?run not found\b/i.test(rejection(cause) ?? "");
}

export const request: ResearchRequest = async (action, runId, configJson, signal) => {
  const response = await requestJson("POST", "/api/autoresearch", { action, runId, configJson }, undefined, signal);

  return decode(ui.AutoresearchResponseSchema, response).dataJson;
};

// Read just the header and the selected round, even for runs with thousands of trials.
export async function cloneSetup(id: string, trial: string | null, inputs: string | null, signal: AbortSignal) {
  if (!isUuid(id) || id.includes("~") || (trial !== null && inputs !== null)) return;
  const selection = trial ?? inputs;

  if (selection !== null && inputs !== "-1" && (!/^\d+$/.test(selection) || Number(selection) > maxResearchRounds))
    return;
  const index = Number(trial);
  const payload = JSON.stringify({ revision: -1, after: index - 1, until: index });
  const { run } = parseResearchDelta(await request("sync", id, payload, signal));

  if (!run || run.id !== id) return;

  if (inputs !== null) {
    const { config, revision } = run;
    const { fleet } = config;

    if (!fleet || !canBranch(run)) return;
    const round = Number(inputs);

    const files =
      round === -1
        ? fleet.inputs
        : (await loadTrials(request, id, [round], signal)).find(
            (item) => item.index === round && item.decision !== "pending" && !item.pruned,
          )?.artifacts;

    if (!files?.length) return;
    const reuse = files.map(({ path }) => ({ runId: id, index: round, path }));

    return { config: { ...config, fleet: { ...fleet, dataPaths: [], reuse } }, revision };
  }

  if (trial === null) return { config: run.config, revision: run.revision };
  const source = run.trials.find((t) => t.index === index);

  if (!canBranch(run) || !source || source.decision === "pending") return;

  return {
    config: { ...run.config, shareCache: false, cacheFromRunId: "", fromRunId: id, fromIndex: index },
    revision: run.revision,
  };
}

export function canBranch(run: ResearchRun) {
  return run.config.mode === "measure" && !run.config.scenarioPath && !!run.revision;
}

export function researchApi(scope: string) {
  const key = `Autoresearch:${scope}`;
  const historyPrefix = `${key}:history:`;
  const sourcePrefix = `${key}:source:`;

  const history = (before = "") =>
    new SharedRead(queries, historyPrefix + before, (signal) => historyPage(request, before, signal), 0);

  const list = history();
  const plans = researchPlans(request);
  const templates = new SharedRead(queries, `${key}:templates`, (signal) => plans.templates(signal), 0);
  const runKey = (id: string) => `${key}:${id}`;

  // A run outside the recent history page can still exist. Check the header without loading any rounds.
  function source(id: string) {
    const header = new SharedRead(
      queries,
      sourcePrefix + id,
      async (signal) => {
        try {
          const payload = JSON.stringify({ revision: -1, after: 0, until: 0 });

          return parseResearchDelta(await request("sync", id, payload, signal)).run?.id === id;
        } catch (cause) {
          if (cause instanceof Error && missingRun(cause)) return false;
          throw cause;
        }
      },
      0,
    );

    return {
      id,
      get available() {
        return list.data?.runs.some((entry) => entry.id === id) || header.data;
      },
    };
  }

  function refreshHistory() {
    // Drop older pages and cancel reads started before deletion, including the cache picker.
    queries.forget((candidate) => candidate.startsWith(historyPrefix) || candidate.startsWith(sourcePrefix));
  }

  function detail(id: string) {
    const name = runKey(id);

    return new SharedRead<RunResult>(
      queries,
      name,
      async (signal) => {
        const previous = queries.snapshot<RunResult>(name).data;

        try {
          return await syncRun(
            request,
            id,
            previous === "deleted" || previous === "missing" ? undefined : previous,
            signal,
          );
        } catch (cause) {
          signal.throwIfAborted();

          if (!(cause instanceof Error && missingRun(cause))) throw cause;
          // A failed read would keep displaying the last good snapshot, including the transcript.
          refreshHistory();

          return "missing";
        }
      },
      0,
    );
  }

  const deleting = new Set<string>();

  function deleted(id: string, open: string) {
    if (deleting.has(id)) return;
    refreshHistory();

    if (open.toLowerCase() !== id) return;
    queries.forget(runKey(open), false);
    queries.set(runKey(open), "missing", true);
  }

  async function remove(id: string) {
    let result: RunResult = "deleted";

    try {
      deleting.add(id.toLowerCase());
      await request("delete", id, "");
    } catch (cause) {
      if (!(cause instanceof Error && missingRun(cause))) {
        // The gateway may have committed the deletion before the connection dropped.
        queries.invalidate(list.key);
        queries.invalidate(runKey(id));
        throw cause;
      }

      result = "missing";
    } finally {
      deleting.delete(id.toLowerCase());
    }

    queries.forget(runKey(id), false);
    queries.set(runKey(id), result, true);
    refreshHistory();
  }

  async function change(action: Control | "start", id: string, config?: ResearchConfig) {
    try {
      // The response can omit trials. Keep the revision and the index from the last successful sync together.
      await request(action, id, config ? JSON.stringify(config) : "");
    } finally {
      // A missed reply can still mean the gateway accepted the change.
      queries.invalidate(list.key);
      queries.invalidate(runKey(id));
    }
  }

  async function mark(id: string, index: number, marked: boolean) {
    try {
      await markTrial(request, id, index, marked);
    } finally {
      queries.invalidate(runKey(id));
    }
  }

  async function enqueue(id: string, hypothesis: string) {
    try {
      await plans.enqueue(id, hypothesis);
    } finally {
      queries.invalidate(runKey(id));
      queries.invalidate(list.key);
    }
  }

  return { history, list, source, refreshHistory, detail, deleted, remove, change, mark, plans, templates, enqueue };
}

export type ResearchApi = ReturnType<typeof researchApi>;

export const runHref = (id: string) => `/autoresearch?run=${encodeURIComponent(id)}`;

export const cloneHref = (id: string, index?: number) =>
  `/autoresearch?create=1&clone=${encodeURIComponent(id)}${index === undefined ? "" : `&trial=${index}`}`;
