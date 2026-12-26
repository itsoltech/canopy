import type { ResearchTrial } from "@canopy/domain/autoresearch";
import { collectAssets, transferAssets } from "./autoresearch-assets.ts";
import { finishBatch, recordTask, type TaskContext } from "./autoresearch-batch-store.ts";
import { dispatchBatch } from "./autoresearch-dispatch.ts";
import { measure } from "./autoresearch-evaluation.ts";
import { assignedRoot, nodeRoot } from "./autoresearch-fleet.ts";
import { researchStep, saveStep, type ResearchStep, type ResearchState } from "./autoresearch-state.ts";
import { requireResearchPlacement } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

// Limit WAL traffic during large streams. Always publish the final count at a phase boundary.
function counters(ctx: TaskContext, inputs?: ResearchTrial) {
  let bytes = inputs?.transferredBytes ?? 0;
  let reused = inputs?.reusedBytes ?? 0;
  let previous = Date.now();

  return {
    total: () => ({ bytes, reused }),
    async progress(transferred: number, hit: number) {
      ctx.signal.throwIfAborted();
      bytes = (inputs?.transferredBytes ?? 0) + transferred;
      reused = (inputs?.reusedBytes ?? 0) + hit;

      if (Date.now() - previous < 500) return;
      previous = Date.now();
      await recordTask(ctx, { bytes, reused });
    },
  };
}

async function runTask(ctx: TaskContext, step: ResearchStep, rootPath: string) {
  const { core, state, node, signal, task } = ctx;
  const { run } = state;
  const inputs = counters(ctx);
  await transferAssets(core, state, node, rootPath, signal, inputs.progress);
  signal.throwIfAborted();
  await nodeRoot(core, state, node);
  await recordTask(ctx, { phase: "sent", ...inputs.total() });
  const trials = run.trials.filter((trial) => trial.index <= task.index);
  const selected = { ...state, run: { ...run, trials } };
  const placement = { workerId: node.workerId, rootPath, experimentId: task.requestId };
  const { next, cache, outputs } = await measure(core, { ...step, state: selected }, signal, placement);
  const trial = next.run.trials.at(-1);

  if (!trial || trial.index !== task.index || trial.decision === "pending")
    throw new InvalidError("The measurement stopped before all stages finished.");
  const measured = await recordTask(ctx, { phase: "measured", trial, outputs: outputs ?? "", cache });

  return { task: measured, trial: { ...trial, transferredBytes: measured.uploaded, reusedBytes: measured.reused } };
}

async function capture(ctx: TaskContext, rootPath: string, trial: ResearchTrial) {
  const { core, state, task, node, signal } = ctx;
  const outputs = counters(ctx, trial);
  const artifacts = await collectAssets(core, state, node, rootPath, task.outputs ?? "", signal, outputs.progress);
  await recordTask(ctx, { phase: "saved", trial, artifacts, ...outputs.total() });
}

async function execute(ctx: TaskContext, step: ResearchStep) {
  const { core, state, node, task } = ctx;

  if (task.phase === "saved") return;

  if (!core.link.connections.get(node.workerId)?.isOpen || !core.link.connections.get(state.workerId)?.isOpen) {
    // A revoked worker or expired pool lease cannot reconnect for this job.
    await requireResearchPlacement(core, state);
    await assignedRoot(core, state, node);

    return;
  }

  const rootPath = await nodeRoot(core, state, node);

  if (task.phase === "preparing") {
    const measured = await runTask(ctx, step, rootPath);

    return capture({ ...ctx, task: measured.task }, rootPath, measured.trial);
  }

  const trial = state.run.trials.find((t) => t.index === task.index);

  if (!trial) throw new InvalidError("The worker’s measurement is missing.");

  return capture(ctx, rootPath, trial);
}

async function attemptTask(ctx: TaskContext, step: ResearchStep) {
  const { core, state, node, task } = ctx;
  const links = core.link.connections;
  const primary = links.get(state.workerId);
  const target = links.get(node.workerId);

  try {
    await execute(ctx, step);
  } catch (error) {
    // Another measurement may still be running when the interrupted link comes back.
    // Only resume copying if the durable phase proves no measurement is in flight.
    if (
      primary?.isOpen &&
      target?.isOpen &&
      links.get(state.workerId) === primary &&
      links.get(node.workerId) === target
    )
      throw error;
    const { state: current } = await researchStep(core, state.run.id);
    const saved = current.batch?.find((t) => t.requestId === task.requestId);

    if (saved?.phase !== "preparing" && saved?.phase !== "measured") throw error;

    if (!primary || !target) throw error;
  }
}

async function interrupted(core: GatewayCore, state: ResearchState) {
  const { row, state: current } = await researchStep(core, state.run.id);

  if (row.status !== "running" && row.status !== "paused") return true;

  if (current.batch?.every((t) => t.phase === "saved")) return false;
  // A reconnect can safely resume interrupted copies, including an output awaiting collection.
  const nodes = current.run.infrastructure!.nodes;

  if (
    nodes.every((n) => n.round === undefined || core.link.connections.get(n.workerId)?.isOpen) &&
    core.link.connections.get(state.workerId)?.isOpen
  )
    return false;
  await offline(core, state);

  return true;
}

async function offline(core: GatewayCore, state: ResearchState) {
  await core[coreState].actions.transaction(async () => {
    const { row, state: current } = await researchStep(core, state.run.id);

    if (current.requestId !== state.requestId || row.status !== "running") return;
    const { run } = current;
    const infrastructure = run.infrastructure!;
    const message = "Reconnect the worker to resume the file transfer.";

    if (infrastructure.message === message) return;

    const nodes = infrastructure.nodes.map((node) =>
      core.link.connections.get(node.workerId)?.isOpen ? node : { ...node, status: "offline" as const },
    );

    await saveStep(core, row, { ...current, run: { ...run, infrastructure: { ...infrastructure, nodes, message } } });
  });
}

export async function runBatch(
  core: GatewayCore,
  initial: ResearchStep,
  stop: AbortSignal,
  reason: (error: InvalidError | undefined) => string,
) {
  const step = initial.state.sent ? initial : await dispatchBatch(core, initial);

  if (!step || stop.aborted) return;
  const { state } = step;
  const { run, batch } = state;

  if (!batch?.length) throw new InvalidError("The active set of trials could not be recovered.");

  if (batch.some((task) => task.phase === "sent"))
    return finishBatch(
      core,
      state,
      "A worker lost contact during measurement. Check the original trial before starting a new run.",
    );
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, stop]);
  const deadline = run.createdAt + (run.config.maxMinutes ?? Infinity) * 60_000;
  let checking: Promise<void> | undefined;

  async function check() {
    try {
      if (Date.now() >= deadline) return controller.abort();
      const current = await researchStep(core, run.id);

      if (!["running", "paused"].includes(current.row.status)) controller.abort();
    } catch {
      controller.abort();
    }
  }

  const timer = setInterval(() => {
    checking ??= check().finally(() => {
      checking = undefined;
    });
  }, 1000);

  try {
    if (Date.now() >= deadline) return await finishBatch(core, state);

    const completed = await Promise.allSettled(
      batch.map(async (task) => {
        const node = run.infrastructure!.nodes.find((n) => n.workerId === task.workerId);

        if (!node) throw new InvalidError("This worker is no longer assigned to the experiment.");
        await attemptTask({ core, state, task, node, signal }, step);
      }),
    );

    if (stop.aborted) return;
    const failed = completed.find((r) => r.status === "rejected");

    if (!failed && Date.now() < deadline && (await interrupted(core, state))) return;
    await finishBatch(
      core,
      state,
      failed ? reason(failed.reason instanceof InvalidError ? failed.reason : undefined) : undefined,
    );
  } finally {
    clearInterval(timer);
    await checking;
  }
}
