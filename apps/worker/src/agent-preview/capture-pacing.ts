import { MAX_PREVIEW_FPS } from "@canopy/domain/agent-tool-settings";
import type { PreviewUpdate } from "./types.ts";
import type { PreviewWatch } from "./watch.ts";

export interface Capture {
  readonly started: number;
  readonly durationMs: number;
  readonly source: "browser" | "native" | "cli" | "verified-cli";
}

export function captureSample(started: number, source: Capture["source"]): Capture {
  return { started, source, durationMs: performance.now() - started };
}

const frameKeys = new WeakMap<PreviewUpdate, string>();

/** Hash the whole encoded image once across viewers. Never retain a passive window image for comparison. */
export function frameKey(frame: PreviewUpdate): string | undefined {
  if (!frame.data || frame.agentObservation) return;
  const cached = frameKeys.get(frame);

  if (cached) return cached;

  const key = JSON.stringify([
    Bun.hash.xxHash3(frame.data).toString(),
    frame.targetId,
    frame.width,
    frame.height,
    frame.viewportWidth,
    frame.viewportHeight,
    frame.cursor,
    frame.followingAgent && frame.title,
  ]);

  frameKeys.set(frame, key);

  return key;
}

// A portable window capture starts two inventory processes in addition to the screenshot.
const SOURCE_FPS = { "verified-cli": 6, cli: 12, browser: MAX_PREVIEW_FPS, native: MAX_PREVIEW_FPS };
const MAX_IDLE_MS = { "verified-cli": 400, cli: 400, browser: 100, native: 250 };
const BYTES_PER_SECOND = 12 * 1024 * 1024;

/** One schedule per shared source. A paused or static viewer should not permanently consume another group's share. */
export class CapturePacing {
  #last: string | undefined;
  #activeUntil = 0;
  #pollingUntil = 0;
  #bytes = 0;
  #repeats = 0;

  competesWith(source: Capture["source"]): boolean {
    // Even an unchanging CLI source still starts processes. Include it in the other CLI sources' share.
    const now = performance.now();

    return now < this.#activeUntil || ((source === "verified-cli" || source === "cli") && now < this.#pollingUntil);
  }

  observe(update: PreviewUpdate): void {
    const key = frameKey(update);
    this.#bytes = update.data?.byteLength ?? 0;

    if (key && key === this.#last) this.#repeats = Math.min(5, this.#repeats + 1);
    else {
      this.#last = key;
      this.#repeats = 0;
      this.#activeUntil = performance.now() + 750;
    }
  }

  resume(): boolean {
    if (!this.#repeats) return false;
    this.#repeats = 0;

    return true;
  }

  waitMs(
    watches: ReadonlyMap<string, PreviewWatch>,
    activeGroups: (source: Capture["source"]) => number,
    previous?: Capture,
  ): number {
    let due = Infinity;
    let interval = Infinity;

    for (const watch of watches.values()) {
      const wait = watch.nextFrameIn;

      if (Number.isFinite(wait)) {
        due = Math.min(due, wait);
        interval = Math.min(interval, watch.interval);
      }
    }

    if (!previous || !Number.isFinite(due)) return due;
    const { source, started, durationMs } = previous;
    const groups = activeGroups(source);
    const fps = SOURCE_FPS[source];

    if (source === "cli" || source === "verified-cli") this.#pollingUntil = started + 1000;
    const idle = Math.min(MAX_IDLE_MS[source], (1000 / MAX_PREVIEW_FPS) * 2 ** this.#repeats);
    const transfer = (1000 * this.#bytes * watches.size) / BYTES_PER_SECOND;

    const period = Math.max(
      interval,
      idle,
      groups * (1000 / fps),
      groups * transfer,
      durationMs + Math.min(250, durationMs / 2),
    );

    // Measure start-to-start. The viewer's ACK and its presentation deadline still gate delivery.
    return Math.max(0, due - Math.min(100, durationMs), started + period - performance.now());
  }
}
