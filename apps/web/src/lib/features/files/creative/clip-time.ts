import type { CreativeLayer } from "@canopy/domain/creative-preview";
import { clamp } from "./timeline-scale.ts";

/** Inspector values in global frames. The end is exclusive. */
export interface ClipTiming {
  readonly layer: CreativeLayer;
  readonly from: number;
  readonly to: number;
  readonly move: boolean;
  readonly trim: boolean;
}

export interface TimelineDrag {
  readonly id: number;
  readonly x: number;
  readonly anchor: number;
  readonly clip: CreativeLayer | undefined;
  readonly edit: ClipDrag | undefined;
}

interface ClipDrag {
  readonly start: ClipTiming;
  readonly action: "from" | "to" | "move";
  readonly framesPerPixel: number;
}

export function clipDrag(start: ClipTiming, edge: string | undefined, framesPerPixel: number): ClipDrag | undefined {
  if (edge === "from" && start.move && start.trim) return { start, action: "from", framesPerPixel };

  if (edge === "to" && start.trim) return { start, action: "to", framesPerPixel };

  if (edge === undefined && start.move) return { start, action: "move", framesPerPixel };
}

// Always measure from pointer-down. Clamping the pointer to the rendered slice
// would shorten a clip that crosses its boundary and accumulate rounding errors.
export function draggedTime({ start, action, framesPerPixel }: ClipDrag, pixels: number, duration: number): ClipTiming {
  const delta = Math.round(pixels * framesPerPixel);

  if (action === "from") return { ...start, from: clamp(start.from + delta, 0, start.to - 1) };

  if (action === "to") return { ...start, to: clamp(start.to + delta, start.from + 1, duration) };
  const length = start.to - start.from;
  const from = clamp(start.from + delta, 0, duration - length);

  return { ...start, from, to: from + length };
}

export function sameTiming(start: ClipTiming, current: ClipTiming | undefined) {
  return (
    current?.layer === start.layer &&
    current.from === start.from &&
    current.to === start.to &&
    current.move === start.move &&
    current.trim === start.trim
  );
}
