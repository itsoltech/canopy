import type { ResearchTrial } from "@canopy/domain/autoresearch";
import { parentOf } from "@canopy/ui/autoresearch";

type Link = { index: number; parent?: number };

type Point = { x: number; y: number };

export type Branch = Link & Point;

export type Camera = Point & { scale: number };

export type Layout = ReturnType<typeof arrange>;

const INSET = 12;
const COLUMN_GAP = 14;
const ROW_GAP = 30;

export function lineage(trials: readonly ResearchTrial[]) {
  return trials.map((trial) => ({ index: trial.index, parent: parentOf(trials, trial)?.index }));
}

// Keep separate roots for trials without recorded parents. Every leaf gets its own
// column, with the parent halfway between its first and last child.
function place(links: Link[]) {
  let columns = 0;
  let levels = 0;
  const branches: Branch[] = [];

  function visit(link: Link, depth: number): number {
    const children = links.filter((child) => child.parent === link.index);
    const positions = children.map((child) => visit(child, depth + 1));
    const x = positions.length ? (positions[0] + positions[positions.length - 1]) / 2 : columns++;
    levels = Math.max(levels, depth + 1);
    branches.push({ ...link, x, y: depth });

    return x;
  }

  for (const root of links) if (root.parent === undefined) visit(root, 0);

  return { branches, levels, columns };
}

export function arrange(links: Link[], width: number, maxHeight: number, textScale: number) {
  const { columns, levels, branches } = place(links);
  const available = width - 2 * INSET;
  const column = (available + COLUMN_GAP) / columns - COLUMN_GAP;
  const cardWidth = Math.floor(Math.max(132 * textScale, Math.min(264 * textScale, column)));
  const wide = cardWidth >= 224 * textScale;
  const preview = wide ? 2 : cardWidth >= 148 * textScale ? 1 : 0;
  // Wide cards put the outcome and comparison beside the label and result.
  // Tiles stack those four lines. Reserve another line for each row of preview.
  const textHeight = (wide ? 44 : 72) + 20 * preview;
  const cardHeight = Math.ceil(textHeight * textScale) + (wide ? 36 : 24);
  const stepX = cardWidth + COLUMN_GAP;
  const stepY = cardHeight + ROW_GAP;
  const graphWidth = columns * stepX - COLUMN_GAP;
  const graphHeight = levels * stepY - ROW_GAP;
  const height = Math.min(maxHeight, graphHeight + 2 * INSET);
  const fitX = available / graphWidth;
  const fitY = (height - 2 * INSET) / graphHeight;
  const fit = Math.min(1, fitX, fitY);
  const readable = Math.min(1, available / cardWidth, (height - 2 * INSET) / cardHeight);

  return {
    width,
    height,
    fit,
    fitX,
    fitY,
    readable,
    graphWidth,
    graphHeight,
    cardWidth,
    cardHeight,
    preview,
    wide,
    nodes: branches.map((branch) => ({ ...branch, x: branch.x * stepX, y: branch.y * stepY })),
  };
}

function offset(value: number, extent: number, space: number) {
  "worklet";
  const room = space - extent;

  return room >= INSET * 2 ? room / 2 : Math.max(room - INSET, Math.min(INSET, value));
}

export function constrain(layout: Layout, view: Camera): Camera {
  "worklet";

  return {
    x: offset(view.x, layout.graphWidth * view.scale, layout.width),
    y: offset(view.y, layout.graphHeight * view.scale, layout.height),
    scale: view.scale,
  };
}

export function focus(layout: Layout, index: number, scale: number) {
  const node = layout.nodes.find((entry) => entry.index === index);

  return constrain(layout, {
    scale,
    x: layout.width / 2 - ((node?.x ?? 0) + layout.cardWidth / 2) * scale,
    y: layout.height / 2 - ((node?.y ?? 0) + layout.cardHeight / 2) * scale,
  });
}

export function zoom(layout: Layout, view: Camera, from: Point, to: Point, factor: number) {
  "worklet";
  const scale = Math.min(2.5, Math.max(Math.min(0.7, layout.fit), view.scale * factor));
  const ratio = scale / view.scale;

  return constrain(layout, {
    scale,
    x: to.x - (from.x - view.x) * ratio,
    y: to.y - (from.y - view.y) * ratio,
  });
}

export function hit(layout: Layout, view: Camera, point: Point) {
  "worklet";
  const width = layout.cardWidth * view.scale;
  const height = layout.cardHeight * view.scale;
  let nearest: number | undefined;
  let distance = Infinity;

  // Extend small targets in the overview. Where extensions overlap the closest
  // card wins, and an off-screen card never claims a tap at the edge.
  for (const node of layout.nodes) {
    const x = view.x + node.x * view.scale;
    const y = view.y + node.y * view.scale;

    if (x + width <= 0 || y + height <= 0 || x >= layout.width || y >= layout.height) continue;
    const dx = Math.abs(point.x - x - width / 2);
    const dy = Math.abs(point.y - y - height / 2);

    if (dx <= width / 2 && dy <= height / 2) return node.index;

    if (dx > Math.max(24, width / 2) || dy > Math.max(24, height / 2)) continue;
    const d = dx * dx + dy * dy;

    if (d < distance) {
      nearest = node.index;
      distance = d;
    }
  }

  return nearest;
}
