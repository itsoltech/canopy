import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Schema } from "effect";
import {
  documentEntry,
  researchRun,
  researchTrial,
  type ResearchConfig,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { getResearch, updateResearch, type ResearchRow } from "../store/autoresearch.ts";
import { researchWindow, saveResearchTrial } from "../store/autoresearch-trials.ts";
import { progress } from "./autoresearch-documents.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

// The request is persisted before any provider or evaluator sees it. Only provider turns have replay receipts.
const task = Schema.Struct({
  index: Schema.Int,
  workerId: Schema.String,
  requestId: Schema.String,
  phase: Schema.Literals(["preparing", "sent", "measured", "saved"]),
  outputs: Schema.optional(Schema.String),
  uploaded: Schema.Int,
  reused: Schema.Int,
});

export type ResearchTask = typeof task.Type;

const state = Schema.Struct({
  inventory: Schema.optional(Schema.Array(documentEntry)),
  poolRequests: Schema.optional(Schema.Array(Schema.String)),
  roots: Schema.optional(Schema.Array(Schema.Struct({ workerId: Schema.String, rootPath: Schema.String }))),
  batch: Schema.optional(Schema.Array(task)),
  batchCache: Schema.optional(Schema.String),
  run: researchRun,
  workerId: Schema.String,
  rootPath: Schema.String,
  scratch: Schema.Boolean,
  requestId: Schema.String,
  sent: Schema.Boolean,
  repair: Schema.Boolean,
  repairReason: Schema.optional(Schema.String),
  launching: Schema.optional(Schema.Boolean),
  queuedProposal: Schema.optional(Schema.Boolean),
  origin: Schema.optional(researchTrial),
});

export type ResearchState = typeof state.Type;

export type ResearchStep = { row: ResearchRow; state: ResearchState };

export const readState = Schema.decodeSync(Schema.fromJsonString(state));

export function initialState(
  id: string,
  config: ResearchConfig,
  target: Pick<ResearchState, "scratch" | "rootPath" | "workerId">,
  workerName: string,
  revision: string,
  cacheBytes: number,
): ResearchState {
  const now = Date.now();

  return {
    ...target,
    ...(config.fleet?.pool && {
      poolRequests: Array.from({ length: config.fleet.pool.count }, () => Bun.randomUUIDv7()),
    }),
    requestId: Bun.randomUUIDv7(),
    sent: false,
    repair: false,
    run: {
      id,
      config,
      status: "running",
      phase: config.mode === "measure" ? "baseline" : "research",
      createdAt: now,
      updatedAt: now,
      round: 0,
      threadId: "",
      reviewThreadId: "",
      error: "",
      workerName,
      revision,
      cacheBytes,
      trials: [],
      report: "",
    },
  };
}

export async function researchStep(core: GatewayCore, id: string, window = false): Promise<ResearchStep> {
  const { actions, options } = core[coreState];
  const row = await actions.run(getResearch(options.userId, id));

  if (!row) throw new InvalidError("Research run not found. Refresh the list.");

  const state = readState(row.stateJson);

  if (!window || state.run.config.scenarioPath) return { row, state };
  const trials = await actions.run(researchWindow(options.userId, id));

  return { row, state: { ...state, run: { ...state.run, trials } } };
}

export async function saveStep(
  core: GatewayCore,
  row: ResearchRow,
  next: ResearchState,
  cache = row.cache,
  trial?: ResearchTrial,
) {
  const { actions, options } = core[coreState];
  const updatedAt = Date.now();

  let run: ResearchRun = {
    ...next.run,
    updatedAt,
    cacheBytes: cache.byteLength,
    trials: [],
    ...(next.run.status !== "running" && next.run.status !== "paused" && { finishedAt: updatedAt }),
  };

  const ended = run.status !== "running" && run.status !== "paused";

  if (ended && (row.status === "running" || row.status === "paused")) {
    const delivery = progress(next);

    if (delivery)
      run = {
        ...run,
        report: [
          `**${delivery.summary}**`,
          run.report || "No final report. Export the saved rounds to see the available material and reviews.",
        ].join("\n\n"),
      };
  }

  if (ended && run.infrastructure) {
    const nodes = run.infrastructure.nodes.map((node) =>
      node.round === undefined
        ? node
        : { ...node, round: undefined, status: run.status === "failed" ? ("failed" as const) : ("ready" as const) },
    );

    run = { ...run, infrastructure: { nodes, pending: [], message: run.error } };
  }

  if (trial) {
    const added = await actions.run(saveResearchTrial(options.userId, row.id, row.revision + 1, trial));

    if (run.config.mode === "sources") run = { ...run, sourceCount: (run.sourceCount ?? 0) + added };
    else if (trial.decision !== "pending") run = { ...run, evaluatorMs: (run.evaluatorMs ?? 0) + trial.durationMs };
  }

  // Keep the digests of measured outputs until deletion, even if a disconnect
  // prevented the last transfer from being recorded in the trial.
  const uncollected = ended ? next.batch?.filter((task) => task.phase === "measured" && task.outputs) : undefined;

  const saved = await actions.run(
    updateResearch(options.userId, {
      ...row,
      stateJson: JSON.stringify({
        ...next,
        inventory: ended ? undefined : next.inventory,
        run,
        ...(ended && { batch: uncollected?.length ? uncollected : undefined, batchCache: undefined }),
        origin: run.phase === "baseline" ? next.origin : undefined,
      }),
      status: run.status,
      cache,
    }),
  );

  if (!saved) throw new InvalidError("This research run changed. Refresh the list.");

  if (ended && (row.status === "running" || row.status === "paused")) {
    const question = run.config.question.replace(/\s+/g, " ").trim().slice(0, 100);

    core.hub.publishOverview(
      create(ui.OverviewUpdateSchema, {
        change: { case: "autoresearchFinished", value: { runId: row.id, question, status: run.status } },
      }),
    );
  }

  return run;
}

export function nextStep(state: ResearchState, change: Partial<ResearchRun>, repairReason?: string): ResearchState {
  return {
    ...state,
    requestId: Bun.randomUUIDv7(),
    sent: false,
    repair: repairReason !== undefined,
    repairReason,
    run: { ...state.run, ...change },
  };
}

export function finishTrial(state: ResearchState, trial: ResearchTrial, revision = state.run.revision) {
  const { run } = state;
  const trials = [...run.trials.filter((item) => item.index !== trial.index), trial];

  return nextStep(state, {
    phase: "research",
    round: trial.index,
    revision,
    trials,
  });
}
