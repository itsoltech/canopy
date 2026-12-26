import { meetsLimit, type ResearchConfig, type ResearchRun, type ResearchTrial } from "@canopy/domain/autoresearch";
import { metricValue } from "./autoresearch-series.ts";
import { records } from "./autoresearch.ts";

export { branchMap, type BranchGroup, type BranchScope } from "./autoresearch-branches.ts";

export { metricSeries, type MetricPoint } from "./autoresearch-series.ts";

export interface ResearchIndex {
  config: ResearchConfig;
  trials: readonly ResearchTrial[];
  byId: ReadonlyMap<number, ResearchTrial>;
  parent(id: number): ResearchTrial | undefined;
  children(id: number): readonly ResearchTrial[];
  path(id: number, from?: number): ResearchTrial[];
  size(id: number): number;
  leaves: number;
  best: ResearchTrial | undefined;
  bestPath: ReadonlySet<number>;
  // Every subtree occupies [offset, offset + size) in preorder.
  order: readonly ResearchTrial[];
  offset(id: number): number;
  depth(id: number): number;
  leader(trials: readonly ResearchTrial[]): ResearchTrial | undefined;
}

function sources(trial: ResearchTrial) {
  return trial.sourceCount ?? trial.sources.length;
}

function rank(config: ResearchConfig, trial: ResearchTrial) {
  if (config.mode === "sources") return trial.decision === "supported" ? sources(trial) : undefined;
  const value = metricValue(trial, config.metric);

  if (value === undefined || trial.pruned || trial.decision === "pending" || trial.decision === "guardrail") return;

  if (!meetsLimit(config, trial.metrics)) return;

  return config.direction === "min" ? -value : value;
}

// Equal scores keep the earliest result even when a group is in tree order.
function strongest(config: ResearchConfig, trials: readonly ResearchTrial[], start = 0, end = trials.length) {
  let best: ResearchTrial | undefined;
  let score = -Infinity;

  for (let i = start; i < end; i++) {
    const trial = trials[i]!;
    const value = rank(config, trial);

    if (value !== undefined && (value > score || (value === score && best && trial.index < best.index))) {
      best = trial;
      score = value;
    }
  }

  return best;
}

/** Build once per synced run. Missing and forward parent references start separate trees. */
export function researchIndex(run: ResearchRun): ResearchIndex {
  const trials = records(run);
  const byId = new Map<number, ResearchTrial>();
  const children = new Map<number, ResearchTrial[]>();
  const roots: ResearchTrial[] = [];

  function parent(id: number) {
    const parentId = byId.get(id)?.parentIndex;

    return parentId !== undefined && parentId < id ? byId.get(parentId) : undefined;
  }

  function path(id: number, from?: number) {
    const result: ResearchTrial[] = [];

    for (let trial = byId.get(id); trial; trial = parent(trial.index)) {
      result.push(trial);

      if (trial.index === from) break;
    }

    return result.reverse();
  }

  // The compact index is sorted by round. All possible parents precede their children.
  for (const trial of trials) {
    byId.set(trial.index, trial);
    const origin = parent(trial.index);

    if (!origin) {
      roots.push(trial);
      continue;
    }

    const siblings = children.get(origin.index);

    if (siblings) siblings.push(trial);
    else children.set(origin.index, [trial]);
  }

  // An explicit stack also handles runs consisting of one very long chain.
  const order: ResearchTrial[] = [];
  const offsets = new Map<number, number>();
  const depths: number[] = [];
  const sizes: number[] = [];
  const stack = roots.reverse();

  while (stack.length) {
    const trial = stack.pop()!;
    const origin = parent(trial.index);
    offsets.set(trial.index, order.length);
    order.push(trial);
    depths.push(origin ? depths[offsets.get(origin.index)!]! + 1 : 0);
    sizes.push(1);
    const next = children.get(trial.index);

    if (next) for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]!);
  }

  for (let i = order.length - 1; i >= 0; i--) {
    const origin = parent(order[i]!.index);

    if (origin) sizes[offsets.get(origin.index)!]! += sizes[i]!;
  }

  const best = strongest(run.config, trials);
  const offset = (id: number) => offsets.get(id) ?? -1;

  return {
    config: run.config,
    trials,
    byId,
    parent,
    children: (id) => children.get(id) ?? [],
    path,
    size: (id) => sizes[offset(id)] ?? 0,
    leaves: trials.length - children.size,
    best,
    bestPath: new Set(best ? path(best.index).map((trial) => trial.index) : []),
    order,
    offset,
    depth: (id) => depths[offset(id)] ?? 0,
    leader: (group) => strongest(run.config, group),
  };
}

// Compare disjoint directions at the first fork. A run with no fork has one direction.
function directions(index: ResearchIndex) {
  const roots = index.trials.filter((trial) => {
    if (!trial.index) return false;
    const origin = index.parent(trial.index);

    return origin ? origin.index === 0 : index.size(trial.index) > 1;
  });

  if (roots.length !== 1) return roots;
  let next = index.children(roots[0]!.index);

  while (next.length === 1) next = index.children(next[0]!.index);

  return next.length ? next : roots;
}

export function topBranches(index: ResearchIndex, limit = 3) {
  const branches = [];

  for (const root of directions(index)) {
    const start = index.offset(root.index);
    const count = index.size(root.index);
    const best = strongest(index.config, index.order, start, start + count);

    if (best) branches.push({ root, best, count, score: rank(index.config, best)! });
  }

  branches.sort((a, b) => b.score - a.score || a.best.index - b.best.index);

  return branches.slice(0, Math.max(0, limit)).map(({ root, best, count }) => ({ root, best, count }));
}

export type TrialFilter = "all" | "marked" | "eligible" | "bestPath" | ResearchTrial["decision"];

export type TrialSort = "newest" | "oldest" | "highest" | "lowest" | "sources" | "duration";

export interface TrialQuery {
  query?: string;
  filter?: TrialFilter;
  sort?: TrialSort;
  metric?: string;
  page?: number;
  pageSize?: number;
  root?: number | undefined;
  marked?: boolean;
}

function matches(index: ResearchIndex, trial: ResearchTrial, filter: TrialFilter) {
  switch (filter) {
    case "all":
      return true;
    case "marked":
      return trial.marked;
    case "eligible":
      return index.config.mode === "measure" && rank(index.config, trial) !== undefined;
    case "bestPath":
      return index.bestPath.has(trial.index);
    case "guardrail":
      return (
        trial.decision === "guardrail" || (trial.decision === "baseline" && !meetsLimit(index.config, trial.metrics))
      );
    default:
      return trial.decision === filter;
  }
}

function compare(a: ResearchTrial, b: ResearchTrial, sort: TrialSort, metric: string) {
  if (sort === "sources") return sources(b) - sources(a);

  if (sort === "duration") return b.durationMs - a.durationMs;
  const left = metricValue(a, metric);
  const right = metricValue(b, metric);

  if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);

  return sort === "lowest" ? left - right : right - left;
}

function pageOf(rows: readonly ResearchTrial[], options: TrialQuery) {
  const size = Math.max(1, Math.trunc(options.pageSize ?? 25));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.max(0, Math.min(pages - 1, Math.trunc(options.page ?? 0)));
  const newest = !options.sort || options.sort === "newest";
  const end = rows.length - page * size;

  const trials = newest
    ? rows.slice(Math.max(0, end - size), end).reverse()
    : rows.slice(page * size, (page + 1) * size);

  return { trials, page, pages, total: rows.length };
}

/** Page numbers start at zero. Filtering never changes the run's selection or parent links. */
export function trialPage(index: ResearchIndex, options: TrialQuery = {}) {
  const { root, sort = "newest", metric = index.config.metric, filter = "all", marked } = options;
  const query = options.query?.trim().toLowerCase();
  const chronological = sort === "newest" || sort === "oldest";

  if (chronological && !query && !marked && filter === "all" && root === undefined)
    return pageOf(index.trials, options);
  const id = query?.match(/^(?:#|round\s+)(\d+)$/)?.[1];
  const exact = id === undefined ? undefined : index.byId.get(Number(id));

  if (id !== undefined && !exact) return pageOf([], options);
  const candidates = exact ? [exact] : index.trials;
  const start = root === undefined ? 0 : index.offset(root);
  const end = root === undefined ? index.trials.length : start + index.size(root);

  const rows = candidates.filter((trial) => {
    if (marked && !trial.marked) return false;

    if (root !== undefined) {
      const offset = index.offset(trial.index);

      if (offset < start || offset >= end) return false;
    }

    if (!matches(index, trial, filter)) return false;

    return (
      id !== undefined ||
      !query ||
      String(trial.index) === query ||
      trial.hypothesis.toLowerCase().includes(query) ||
      trial.prediction?.toLowerCase().includes(query) ||
      trial.falsification?.toLowerCase().includes(query)
    );
  });

  if (!chronological) rows.sort((a, b) => compare(a, b, sort, metric) || b.index - a.index);

  return pageOf(rows, options);
}
