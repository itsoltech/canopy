import type { CreativeSelection } from "@canopy/domain/creative-preview";

/** Repeated presses double the speed. Changing direction starts at normal speed. */
export function shuttleRate(rate: number, direction: 1 | -1) {
  return direction * (Math.sign(rate) === direction ? Math.min(8, Math.abs(rate) * 2) : 1);
}

/** A browser can reject a higher speed. Keep playing at its last supported rate. */
export function forwardRate(node: HTMLVideoElement, speed: number) {
  try {
    node.playbackRate = speed;
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotSupportedError")) throw error;
  }

  return node.playbackRate;
}

interface ReverseOptions {
  readonly frame: number;
  readonly framesPerSecond: number;
  readonly range: CreativeSelection;
  readonly loop: boolean;
  readonly move: (frame: number) => void;
  readonly pause: () => void;
}

/** Keep the media paused. Sample elapsed time after each seek so a slow remote
 * decode skips stale frames instead of accumulating requests or slowing the clock. */
export function reversePlayback(node: HTMLVideoElement, options: ReverseOptions) {
  const { frame, framesPerSecond, range, loop, move, pause } = options;
  const { from, to } = range;
  const start = frame < from || frame >= to ? to - 1 : frame;
  let current = frame;
  let started: number | undefined;
  let request: number | undefined;

  function schedule() {
    if (node.seeking) node.addEventListener("seeked", schedule, { once: true });
    else request = requestAnimationFrame(tick);
  }

  function tick(now: number) {
    if (node.seeking) return schedule();
    started ??= now;
    const steps = Math.floor(((now - started) / 1000) * framesPerSecond);
    const target = start - steps;
    const next = loop && target < from ? to - 1 - ((from - target - 1) % (to - from)) : Math.max(from, target);

    if (next !== current) {
      current = next;
      move(next);
    }

    if (!loop && next === from) pause();
    else if (to - from > 1) schedule();
  }

  schedule();

  return () => {
    if (request !== undefined) cancelAnimationFrame(request);
    node.removeEventListener("seeked", schedule);
  };
}
