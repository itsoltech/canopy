import type { ResearchAsset, ResearchNode, ResearchTrial } from "@canopy/domain/autoresearch";
import { saveResearchTrial } from "../store/autoresearch-trials.ts";
import { applyLimits } from "./autoresearch-limits.ts";
import { decide } from "./autoresearch-results.ts";
import { nextStep, researchStep, saveStep, type ResearchState, type ResearchTask } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export type TaskContext = {
  core: GatewayCore;
  state: ResearchState;
  task: ResearchTask;
  node: ResearchNode;
  signal: AbortSignal;
};

type Update = {
  phase?: ResearchTask["phase"];
  bytes?: number;
  reused?: number;
  trial?: ResearchTrial;
  outputs?: string;
  artifacts?: readonly ResearchAsset[];
  cache?: Uint8Array;
};

function updateNode(node: ResearchNode, task: ResearchTask, change: Update): ResearchNode {
  const ready = change.phase === "saved";

  return {
    ...node,
    status: ready ? "ready" : change.phase === "sent" ? "measuring" : "transferring",
    round: ready ? undefined : task.index,
    completed: node.completed + Number(ready),
    transferredBytes: node.transferredBytes + (change.bytes ?? task.uploaded) - task.uploaded,
    reusedBytes: node.reusedBytes + (change.reused ?? task.reused) - task.reused,
  };
}

// Each task has a durable receipt, independent of response order. Re-read inside the transaction
// so parallel receipts cannot overwrite controls, other workers’ progress or user suggestions.
export async function recordTask(ctx: TaskContext, change: Update) {
  const { core, state, task, node } = ctx;
  const { actions } = core[coreState];

  return actions.transaction(async () => {
    const current = await researchStep(core, state.run.id);
    const { run, batch } = current.state;
    const prior = batch?.find((t) => t.requestId === task.requestId);

    if (
      !prior ||
      !batch ||
      !current.state.sent ||
      state.requestId !== current.state.requestId ||
      (run.status !== "running" && run.status !== "paused")
    )
      throw new InvalidError("The trial has stopped.");
    const infrastructure = run.infrastructure!;
    const nodes = infrastructure.nodes.map((n) => (n.workerId === node.workerId ? updateNode(n, prior, change) : n));

    const updated: ResearchTask = {
      ...prior,
      phase: change.phase ?? prior.phase,
      uploaded: change.bytes ?? prior.uploaded,
      reused: change.reused ?? prior.reused,
      outputs: change.outputs ?? prior.outputs,
    };

    const latest = change.cache && batch.at(-1)?.index === task.index;

    const next: ResearchState = {
      ...current.state,
      batch: batch.map((t) => (t === prior ? updated : t)),
      batchCache: latest ? Buffer.from(change.cache!).toString("base64") : current.state.batchCache,
      run: { ...run, infrastructure: { ...infrastructure, nodes } },
    };

    const trial: ResearchTrial | undefined = change.trial && {
      ...change.trial,
      decision: "pending",
      workerId: node.workerId,
      workerName: node.name,
      artifacts: change.artifacts,
      transferredBytes: updated.uploaded,
      reusedBytes: updated.reused,
    };

    await saveStep(core, current.row, next, undefined, trial);

    return updated;
  });
}

function results(state: ResearchState) {
  const { run, batch } = state;
  const completed: ResearchTrial[] = [];
  const trials = run.trials.filter((t) => t.decision !== "pending");

  for (const task of batch ?? []) {
    if (task.phase !== "saved") continue;
    const trial = run.trials.find((t) => t.index === task.index);

    if (!trial || trial.decision !== "pending") throw new InvalidError("The saved measurement is missing.");

    const decision =
      trial.index === 0
        ? "baseline"
        : trial.pruned
          ? "rejected"
          : decide({ ...state, run: { ...run, trials } }, trial.metrics);

    const final: ResearchTrial = { ...trial, decision };
    trials.push(final);
    completed.push(final);
  }

  return { trials, completed };
}

// Rank and publish in proposal order. Only the last numbered trial can provide the next cache.
export async function finishBatch(core: GatewayCore, previous: ResearchState, failure?: string) {
  const { actions, options } = core[coreState];
  await actions.transaction(async () => {
    const { row, state } = await researchStep(core, previous.run.id, true);
    const { run, batch } = state;

    if (!batch || previous.requestId !== state.requestId || (run.status !== "running" && run.status !== "paused"))
      return;
    const limited = applyLimits({ ...state, sent: false }, Date.now());
    const expired = limited.run.status === "completed";

    if (!expired && !failure && batch.some((t) => t.phase !== "saved")) return;
    const { trials, completed } = results(state);
    let evaluatorMs = run.evaluatorMs ?? 0;

    for (const trial of completed) {
      await actions.run(saveResearchTrial(options.userId, run.id, row.revision + 1, trial));
      evaluatorMs += trial.durationMs;
    }

    const infrastructure = run.infrastructure!;

    const nodes = infrastructure.nodes.map((node): ResearchNode =>
      node.round === undefined ? node : { ...node, status: "failed" },
    );

    const error = expired ? "" : (failure ?? "");

    const next = nextStep(
      { ...state, batch: expired || error ? batch : undefined, batchCache: undefined },
      {
        status: expired ? "completed" : error ? "failed" : run.status,
        phase: "research",
        stopReason: expired ? limited.run.stopReason : run.stopReason,
        evaluatorMs,
        error,
        trials,
        round: completed.at(-1)?.index ?? run.round,
        infrastructure: { nodes, pending: [], message: error },
      },
    );

    const cache =
      state.batchCache === undefined || expired || error ? row.cache : Buffer.from(state.batchCache, "base64");

    await saveStep(core, row, applyLimits(next, Date.now()), cache);
  });
}
