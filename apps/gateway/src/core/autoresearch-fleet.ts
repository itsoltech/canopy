import { type ResearchConfig, type ResearchNode } from "@canopy/domain/autoresearch";
import { evaluatorPlacement } from "../store/autoresearch-work.ts";
import { needsFiles, supportsResearch } from "../worker-pools/research.ts";
import { checkPaths, validateAssets, verifyAssets } from "./autoresearch-assets.ts";
import { preflight } from "./autoresearch-evaluation.ts";
import { validatePool, verifyPool } from "./autoresearch-pool.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export function checkFleet(config: ResearchConfig) {
  const fleet = config.fleet!;
  const { workspaceIds, pool, parallelism, dataPaths, outputPaths, reuse = [] } = fleet;
  const total = 1 + workspaceIds.length + (pool?.count ?? 0);

  if (
    total > 8 ||
    parallelism > total ||
    new Set([config.workspaceId, ...workspaceIds].map((id) => id.toLowerCase())).size !== 1 + workspaceIds.length
  )
    throw new InvalidError("Choose up to eight distinct workers and keep parallel trials within that number.");

  if (pool && (!pool.poolId.trim() || pool.count > parallelism))
    throw new InvalidError("Choose a pool and request no more workers than parallel trials.");

  if (pool && config.rounds > 0 && pool.count > config.rounds)
    throw new InvalidError("Request no more pool workers than the number of rounds.");
  const inputs = [...dataPaths, ...reuse.map((ref) => ref.path)];

  for (const list of [inputs, outputPaths]) {
    if (list.length > 16) throw new InvalidError("Choose up to 16 inputs and 16 output files.");
    checkPaths(list);
  }
}

export async function assignedRoot(core: GatewayCore, state: ResearchState, node: ResearchNode) {
  const { actions, options } = core[coreState];
  const { projectId, fleet } = state.run.config;
  const { worker, workspace, project } = await core.worktrees.ownWorkspace(node.workspaceId);
  const root = workspace.rootPath;
  const frozen = state.roots?.find((entry) => entry.workerId === worker.id);

  if (!worker.owned || worker.id !== node.workerId || project.id !== projectId || (frozen && frozen.rootPath !== root))
    throw new InvalidError("A research workspace moved. Validate the worker selection again.");
  const placement = await actions.run(evaluatorPlacement(options.userId, projectId, node.workspaceId, worker.id, root));

  if (!placement || (node.pool && (!node.leaseId || node.leaseId !== placement.lease)))
    throw new InvalidError("A research worker is no longer assigned to this project.");

  if (worker.id === state.workerId && placement.lease && (needsFiles(fleet!) || fleet?.pool))
    throw new InvalidError("Choose a permanent worker for the project’s files and pool requests.");

  return root;
}

export async function nodeRoot(core: GatewayCore, state: ResearchState, node: ResearchNode) {
  const root = await assignedRoot(core, state, node);
  const { fleet } = state.run.config;
  const link = core.link.connections.get(node.workerId);

  if (!link?.isOpen || !supportsResearch(link.hello.capabilities, needsFiles(fleet!)))
    throw new InvalidError("Connect each research worker, update it and enable Full access.");

  return root;
}

async function selected(core: GatewayCore, state: ResearchState, revision: string) {
  const { config } = state.run;
  const nodes: ResearchNode[] = [];
  const roots = [];

  for (const id of [config.workspaceId, ...config.fleet!.workspaceIds]) {
    const { worker } = await core.worktrees.ownWorkspace(id);

    if (nodes.some((node) => node.workerId === worker.id)) throw new InvalidError("Choose each worker only once.");

    const node: ResearchNode = {
      workerId: worker.id,
      workspaceId: id,
      name: worker.name,
      status: "ready",
      completed: 0,
      transferredBytes: 0,
      reusedBytes: 0,
    };

    const rootPath = await nodeRoot(core, state, node);

    if (nodes.length)
      await preflight(core, { ...state, run: { ...state.run, revision } }, { workerId: worker.id, rootPath });
    else if (worker.id !== state.workerId || rootPath !== state.rootPath)
      throw new InvalidError("The primary workspace changed. Validate the setup again.");
    nodes.push(node);
    roots.push({ workerId: worker.id, rootPath });
  }

  return { nodes, roots };
}

export async function validateFleet(core: GatewayCore, state: ResearchState, revision: string) {
  const fleet = state.run.config.fleet!;
  const { nodes } = await selected(core, state, revision);
  const inputs = needsFiles(fleet) ? await validateAssets(core, state) : [];
  const pool = fleet.pool ? await validatePool(core, state, revision) : undefined;
  const names = nodes.map((node) => node.name).join(", ");

  const summary = [
    "Workers · " + names + ".",
    pool &&
      "When trials are ready, Canopy requests " +
        pool.count +
        (pool.count === 1 ? " worker from " : " workers from ") +
        pool.name +
        ". The estimated compute cost at the configured rate must fit within $" +
        pool.maxCostUsd +
        ".",
    pool?.estimatedUsd === 0 && "The pool has no hourly cost estimate. Actual charges can exceed the estimate.",
    fleet.parallelism > 1 &&
      "Up to " + fleet.parallelism + " trials run together. Canopy compares them in round order.",
    inputs.length && "All selected workers can read the pinned input files.",
  ]
    .filter(Boolean)
    .join(" ");

  return { config: { ...fleet, inputs, pool }, summary };
}

export async function startFleet(core: GatewayCore, state: ResearchState): Promise<ResearchState> {
  const { config, revision } = state.run;
  const fleet = config.fleet!;
  const { nodes, roots } = await selected(core, state, revision);

  if (needsFiles(fleet)) await verifyAssets(core, state);

  if (fleet.pool) await verifyPool(core, state);

  return {
    ...state,
    roots,
    run: { ...state.run, infrastructure: { nodes, pending: [], message: "Preparing the baseline." } },
  };
}
