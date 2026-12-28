import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { MarkerType, type Edge, type Node } from "@xyflow/svelte";
import { createContext } from "svelte";
import { parentOf, pathTo } from "@canopy/ui/autoresearch";

export const [getBranchMap, provideBranchMap] = createContext<{
  readonly run: ResearchRun;
  readonly metric: string;
  choose: (index: number) => void;
}>();

export type BranchNode = Node<
  {
    trial: ResearchTrial;
    parent: ResearchTrial | undefined;
    current: boolean;
    onPath: boolean;
    compact: boolean;
    titled: boolean;
  },
  "trial"
>;

const card = { width: 228, height: 122, column: 252, row: 168 };
const brief = { width: 220, height: 76, column: 240, row: 106 };
const tile = { width: 104, height: 68, column: 116, row: 100 };

// Each leaf has a separate column. A parent spans the midpoints of its outer children.
// Only stored parent links create edges. Runs saved without lineage remain a forest.
export function arrange(trials: readonly ResearchTrial[], availableWidth: number, availableHeight: number) {
  const children = new Map<number, ResearchTrial[]>();
  const roots = [];

  for (const trial of trials) {
    const parent = parentOf(trials, trial);

    if (!parent) roots.push(trial);
    else children.set(parent.index, [...(children.get(parent.index) ?? []), trial]);
  }

  let column = 0;
  let levels = 0;
  const positions = new Map<number, { x: number; y: number }>();

  function visit(trial: ResearchTrial, depth: number): number {
    const next = children.get(trial.index)?.map((child) => visit(child, depth + 1));
    const x = next?.length ? (next[0]! + next.at(-1)!) / 2 : column++;
    levels = Math.max(levels, depth + 1);
    positions.set(trial.index, { x, y: depth });

    return x;
  }

  for (const root of roots) visit(root, 0);

  const size = (shape: typeof card) => ({
    width: (column - 1) * shape.column + shape.width,
    height: (levels - 1) * shape.row + shape.height,
  });

  const full = size(card);
  const tooLarge = full.width * 0.78 > availableWidth - 32 || full.height * 0.78 > availableHeight - 40;
  const small = size(tile);

  const compact =
    tooLarge &&
    (availableWidth < 500 || (small.width * 0.75 < availableWidth && small.height * 0.75 < availableHeight - 68));

  // A deep, narrow tree often has room for a title even when full cards would be too tall.
  const titled =
    compact && size(brief).width <= availableWidth - 32 && size(brief).height * 0.8 <= availableHeight - 68;

  const shape = titled ? brief : compact ? tile : card;
  const bounds = size(shape);

  for (const point of positions.values()) {
    point.x *= shape.column;
    point.y *= shape.row;
  }

  return { positions, compact, titled, shape, bounds };
}

export function tree(trials: readonly ResearchTrial[], current: ResearchTrial, layout: ReturnType<typeof arrange>) {
  const focus = new Set(pathTo(trials, current).map((trial) => trial.index));

  const {
    positions,
    compact,
    shape: { width, height },
  } = layout;

  const edges: Edge[] = [];

  const nodes: BranchNode[] = trials.map((trial) => {
    const parent = parentOf(trials, trial);
    const id = String(trial.index);
    const onPath = focus.has(trial.index);

    if (parent) {
      const color = onPath ? "var(--theme-accent)" : "var(--theme-zinc-400)";
      edges.push({
        id: `${parent.index}-${id}`,
        source: String(parent.index),
        target: id,
        focusable: false,
        selectable: false,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
        style: `stroke: ${color}; stroke-width: ${onPath ? 2.4 : 1.7};`,
      });
    }

    return {
      id,
      type: "trial",
      position: positions.get(trial.index)!,
      width,
      height,
      focusable: false,
      data: { trial, parent, compact, titled: layout.titled, current: trial.index === current.index, onPath },
    };
  });

  return { nodes, edges };
}
