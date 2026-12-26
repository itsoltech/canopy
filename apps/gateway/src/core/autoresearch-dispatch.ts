import { maxResearchRounds, type ResearchNode } from "@canopy/domain/autoresearch";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { preflight } from "./autoresearch-evaluation.ts";
import { nodeRoot } from "./autoresearch-fleet.ts";
import { ensurePool } from "./autoresearch-pool.ts";
import {
  researchStep,
  saveStep,
  type ResearchState,
  type ResearchStep,
  type ResearchTask,
} from "./autoresearch-state.ts";
import { requireResearchPlacement } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

// During proposal and implementation only, the agent needs the index of the last reserved round.
// The persisted counter still denotes the last completed measurement.
export function proposing(state: ResearchState): ResearchState {
  const { run } = state;
  const last = run.infrastructure?.pending.at(-1);

  return last && run.phase === "research" ? { ...state, run: { ...run, round: last } } : state;
}

export function reserveRound(state: ResearchState, next: ResearchState): ResearchState {
  const { run } = next;
  const { infrastructure, config } = run;

  if (!infrastructure || state.run.phase !== "research") return next;
  const pending = [...infrastructure.pending];
  const round = state.run.round;
  let phase = run.phase;

  if (phase === "measure") {
    const trial = run.trials.at(-1);

    if (!trial || trial.index !== round + pending.length + 1 || trial.decision !== "pending")
      throw new InvalidError("The proposed round doesn’t match the active batch.");
    pending.push(trial.index);

    if (pending.length < config.fleet!.parallelism && trial.index < (config.rounds || maxResearchRounds))
      phase = "research";
  } else if (phase === "report" && pending.length) phase = "measure";

  let message = "Preparing the next proposal.";

  if (phase === "measure") message = "Waiting for workers.";

  if (phase === "report") message = "Writing the report.";

  return { ...next, run: { ...run, round, phase, infrastructure: { ...infrastructure, pending, message } } };
}

async function availableNodes(core: GatewayCore, state: ResearchState) {
  const { run } = state;
  const existing = run.infrastructure!.nodes;

  if (run.phase === "baseline") return existing;

  const fixed = existing
    .filter((n) => !n.pool)
    .map((node): ResearchNode => ({
      ...node,
      status: core.link.connections.get(node.workerId)?.isOpen ? "ready" : "offline",
    }));

  if (!run.config.fleet?.pool) return fixed;
  const pool = await ensurePool(core, state);
  const nodes = [...fixed];

  for (const item of pool) {
    const previous = existing.find((n) => n.pool && n.leaseId === item.leaseId);

    if (item.status === "ready" && previous?.status !== "ready") {
      const rootPath = await nodeRoot(core, state, item);
      await preflight(core, { ...state, run: { ...run, phase: "baseline" } }, { workerId: item.workerId, rootPath });
    }

    nodes.push({
      ...item,
      completed: previous?.completed ?? 0,
      transferredBytes: previous?.transferredBytes ?? 0,
      reusedBytes: previous?.reusedBytes ?? 0,
    });
  }

  return nodes;
}

function allocate(state: ResearchState, nodes: readonly ResearchNode[]) {
  const { run } = state;
  const infra = run.infrastructure!;
  const pending = run.phase === "baseline" ? [0] : infra.pending;

  // The baseline stays on the coordinator. Prefer a reserved slot over an
  // equally busy project worker so a small first batch uses the requested machines.
  const available = nodes
    .filter((n) => n.status === "ready" && (run.phase !== "baseline" || n.workerId === state.workerId))
    .sort((a, b) => a.completed - b.completed || Number(!!b.pool) - Number(!!a.pool));

  const waiting =
    (run.phase !== "baseline" && nodes.filter((n) => n.pool).length !== (run.config.fleet?.pool?.count ?? 0)) ||
    nodes.some((n) => n.pool && n.status !== "ready") ||
    available.length < pending.length;

  if (!pending.length) throw new InvalidError("There are no trials ready to measure.");

  const batch: ResearchTask[] = waiting
    ? []
    : pending.map((index, i) => ({
        index,
        workerId: available[i]!.workerId,
        requestId: Bun.randomUUIDv7(),
        phase: "preparing",
        uploaded: 0,
        reused: 0,
      }));

  const assigned = nodes.map((node): ResearchNode => {
    const task = batch.find((t) => t.workerId === node.workerId);

    return task ? { ...node, round: task.index, status: "transferring" } : node;
  });

  const message = waiting
    ? "Waiting for the selected workers to connect."
    : run.phase === "baseline"
      ? "Measuring the baseline."
      : "Measuring the selected trials.";

  return { batch, infrastructure: { nodes: assigned, pending, message } };
}

export async function dispatchBatch(core: GatewayCore, step: ResearchStep) {
  const { actions, options } = core[coreState];
  const { state, row } = step;
  const nodes = await availableNodes(core, state);
  const { batch, infrastructure } = allocate(state, nodes);

  if (!batch.length && JSON.stringify(state.run.infrastructure) === JSON.stringify(infrastructure)) return;
  const next = { ...state, sent: !!batch.length, batch, run: { ...state.run, infrastructure } };

  return actions.transaction(async () => {
    const current = await researchStep(core, row.id);

    if (current.row.revision !== row.revision || current.row.status !== "running") return;

    if (!(await actions.run(ownerModuleEnabled(options.userId, "threads")))) return;
    await requireResearchPlacement(core, state);
    await saveStep(core, row, next);

    if (batch.length) return { row, state: next };

    return;
  });
}
