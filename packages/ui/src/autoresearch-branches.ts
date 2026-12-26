import type { ResearchTrial } from "@canopy/domain/autoresearch";
import type { ResearchIndex } from "./autoresearch-explorer.ts";

export interface BranchScope {
  root?: number;
  pathTo?: number;
  around?: number;
  // Group boundaries are stable round IDs in depth-first order, not numeric ranges.
  first?: number;
  last?: number;
}

export interface BranchGroup {
  first: ResearchTrial;
  count: number;
  roots: number;
  parent: ResearchTrial | undefined;
  parentGroup: number | undefined;
  best: ResearchTrial | undefined;
  onBestPath: boolean;
  selected: boolean;
  scope: BranchScope;
}

interface BranchView {
  trials: ResearchTrial[];
  groups: BranchGroup[];
  count: number;
}

function nearby(index: ResearchIndex, id: number, limit: number) {
  const focus = index.byId.get(id);

  if (!focus) return [];
  const ancestors: ResearchTrial[] = [];

  for (let trial = index.parent(id); trial && ancestors.length < limit - 1; trial = index.parent(trial.index)) {
    ancestors.push(trial);
  }

  // Breadth first, reserving room for context above the selected node. Stop
  // reading children as soon as the detail view fills, even at a very wide fork.
  const capacity = limit - Math.min(ancestors.length, Math.floor(limit / 2));
  const trials = [focus];

  for (let i = 0; i < trials.length && trials.length < capacity; i++) {
    for (const child of index.children(trials[i]!.index)) {
      trials.push(child);

      if (trials.length === capacity) break;
    }
  }

  return ancestors
    .slice(0, limit - trials.length)
    .reverse()
    .concat(trials);
}

function visible(index: ResearchIndex, scope: BranchScope, limit: number) {
  const { around, pathTo, root, first, last } = scope;

  if (around !== undefined) return nearby(index, around, limit);

  if (pathTo !== undefined) return index.path(last ?? pathTo, first);

  const initial = first ?? root;
  const start = initial === undefined ? 0 : index.offset(initial);
  const end = root === undefined ? index.order.length : start + index.size(root);

  return start < 0 ? [] : index.order.slice(start, last === undefined ? end : index.offset(last) + 1);
}

// Keep complete sibling subtrees together when possible. After a few cuts,
// require a balanced split so even a long chain of skewed forks shrinks quickly.
function boundary(index: ResearchIndex, trials: readonly ResearchTrial[], balanced: boolean) {
  const middle = Math.floor(trials.length / 2);
  const inset = Math.max(1, Math.floor(trials.length / (balanced ? 3 : 10)));
  let cut = middle;
  let shallowest = Infinity;

  for (let i = inset; i <= trials.length - inset; i++) {
    const depth = index.depth(trials[i]!.index);

    if (depth > index.depth(trials[i - 1]!.index)) continue;

    if (depth < shallowest || (depth === shallowest && Math.abs(i - middle) < Math.abs(cut - middle))) {
      shallowest = depth;
      cut = i;
    }
  }

  return cut;
}

function partition(index: ResearchIndex, trials: ResearchTrial[], limit: number) {
  const ranges = [trials];
  const first = trials[0]!.index;
  const last = index.offset(trials.at(-1)!.index);

  // In a connected subtree, separate the common trunk up to the first fork.
  // A path may skip entire subtrees, so only do this for a contiguous interval.
  if (last < index.offset(first) + index.size(first) && last - index.offset(first) + 1 === trials.length) {
    const fork = trials.findIndex((trial) => {
      const second = index.children(trial.index)[1];

      return second && index.offset(second.index) <= last;
    });

    if (fork >= 0) ranges.splice(0, 1, trials.slice(0, fork + 1), trials.slice(fork + 1));
  }

  while (ranges.length < 8) {
    const largest = ranges.reduce((a, b) => (a.length >= b.length ? a : b));

    if (largest.length <= limit) break;
    const cut = boundary(index, largest, ranges.length > 3);
    ranges.splice(ranges.indexOf(largest), 1, largest.slice(0, cut), largest.slice(cut));
  }

  return ranges;
}

function summarize(
  index: ResearchIndex,
  trials: ResearchTrial[],
  scope: BranchScope,
  selected: number | undefined,
  previous: BranchGroup[],
): BranchGroup {
  const first = trials[0]!;
  const start = index.offset(first.index);
  let parent = index.parent(first.index);
  let roots = 0;
  let onBestPath = false;
  let containsSelection = false;

  for (const trial of trials) {
    if (trial.index === selected) containsSelection = true;

    if (index.bestPath.has(trial.index)) onBestPath = true;
    const origin = index.parent(trial.index);

    if (origin && index.offset(origin.index) >= start) continue;
    roots++;

    // A cut may cross several branches, or an entire forest of unknown origins.
    // Only roots sharing one recorded external parent can have a group edge.
    if (origin?.index !== parent?.index) parent = undefined;
  }

  const parentOffset = parent ? index.offset(parent.index) : -1;
  const parentGroup = previous.findLast((group) => index.offset(group.first.index) <= parentOffset);

  return {
    first,
    count: trials.length,
    roots,
    parent,
    parentGroup: parentGroup?.first.index,
    best: index.leader(trials),
    onBestPath,
    selected: containsSelection,
    scope: { ...scope, first: first.index, last: trials.at(-1)!.index },
  };
}

/** Render either a small real forest or up to eight expandable groups. */
export function branchMap(index: ResearchIndex, scope: BranchScope = {}, selected?: number, limit = 24): BranchView {
  const size = Math.max(1, Math.trunc(limit));
  const trials = visible(index, scope, size);
  const count = trials.length;
  const groups: BranchGroup[] = [];

  if (count <= size) return { trials, groups, count };

  for (const range of partition(index, trials, size)) {
    groups.push(summarize(index, range, scope, selected, groups));
  }

  return { trials: [], groups, count };
}
