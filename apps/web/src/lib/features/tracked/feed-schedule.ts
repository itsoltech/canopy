import { timestampMs } from "@bufbuild/protobuf/wkt";
import { sourceReading, type SourceStatus } from "./source-groups.ts";

/** How current the shown list is. */
export interface FeedFreshness {
  /** When the oldest part of the list was read (ms); undefined before the first page. */
  generatedAt: number | undefined;
  /** Some rows come from an earlier read the gateway could not renew. */
  stale: boolean;
  /** The gateway is still reading some sources: the list fills in on a later read. */
  refreshing: boolean;
}

/** What a finished read says about when to read again on its own. */
export interface FeedSignal {
  refreshing: boolean;
  /** The earliest time a rate-limited source accepts reads again (ms). */
  retryAt: number | undefined;
}

export const NO_FRESHNESS: FeedFreshness = { generatedAt: undefined, stale: false, refreshing: false };

type Statuses = readonly (SourceStatus | undefined)[];

const least = (a: number | undefined, b: number) => (a === undefined || b < a ? b : a);

/** Freshness of a page read at `loadedAt`: as old as the oldest answer the gateway served from its cache. */
export function feedFreshness(statuses: Statuses, loadedAt: number): FeedFreshness {
  let generatedAt = loadedAt;
  let stale = false;
  let refreshing = false;

  for (const status of statuses) {
    if (!status) continue;
    stale ||= status.stale === true;
    refreshing ||= sourceReading(status);

    if (status.cachedAt) generatedAt = Math.min(generatedAt, timestampMs(status.cachedAt));
  }

  return { generatedAt, stale, refreshing };
}

export function feedSignal(statuses: Statuses): FeedSignal {
  let refreshing = false;
  let retryAt: number | undefined;

  for (const status of statuses) {
    if (!status) continue;
    refreshing ||= sourceReading(status);
    const limits = status.diagnostics?.filter((cause) => cause.reason === "rate_limited") ?? [];

    if (status.state !== "rate_limited" && !limits.length) continue;

    for (const at of [status.retryAt, ...limits.map((cause) => cause.retryAt)]) {
      if (at) retryAt = least(retryAt, timestampMs(at));
    }
  }

  return { refreshing, retryAt };
}

/** Waits between silent reads while the gateway is still reading, then every `STEADY_MS`, for `WINDOW_MS` at most. */
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const VISIBLE_REFRESH_MS = 120_000;
const STEADY_MS = 15_000;
const WINDOW_MS = 120_000;

/** A rate-limited source is read again this long after its `retryAt`, plus up to `JITTER_MS`. */
const RETRY_AFTER_MS = 1000;
const JITTER_MS = 2000;

/** Two reads for a rate limit are at least this far apart. */
const MIN_GAP_MS = 5000;

export interface ScheduleClock {
  now: () => number;
  random: () => number;
}

/**
 * When a feed reads again without being asked: one timer, armed only while the document is visible.
 *
 * - While the gateway is still reading (`refreshing`): quick checks, backing off to 15 s for at most 2 minutes.
 * - A settled visible list rechecks its cached view every two minutes unless waiting on a rate limit.
 * - After the earliest `retryAt` of a rate-limited source: 1 s later plus a little jitter, once per `retryAt`, and
 *   never less than 5 s after the previous read it started.
 *
 * `plan()` takes the result of each finished first-page read; `restart()` begins the waits again after the owner
 * acts (a refresh, a filter).
 */
export class FeedSchedule {
  readonly #run: () => void;
  readonly #clock: ScheduleClock;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #due: number | undefined;
  #paused = false;
  #attempt = 0;
  #windowStart: number | undefined;
  #lastRun = 0;
  #retryAt: number | undefined;
  #answered: number | undefined;

  constructor(run: () => void, clock: ScheduleClock = { now: Date.now, random: Math.random }) {
    this.#run = run;
    this.#clock = clock;
  }

  plan(signal: FeedSignal): void {
    const now = this.#clock.now();
    let due: number | undefined;

    if (signal.refreshing) {
      this.#windowStart ??= now;

      if (now - this.#windowStart < WINDOW_MS) due = now + (BACKOFF_MS[this.#attempt] ?? STEADY_MS);
    } else {
      this.#windowStart = undefined;
      this.#attempt = 0;
    }

    this.#retryAt = signal.retryAt === this.#answered ? undefined : signal.retryAt;

    if (this.#retryAt !== undefined) {
      const after = this.#retryAt + RETRY_AFTER_MS + this.#clock.random() * JITTER_MS;
      due = least(due, Math.max(after, this.#lastRun + MIN_GAP_MS));
    }

    if (due === undefined && this.#retryAt === undefined) {
      this.#windowStart = undefined;
      this.#attempt = 0;
      due = now + VISIBLE_REFRESH_MS;
    }

    this.#due = due;
    this.#arm();
  }

  restart(): void {
    this.#attempt = 0;
    this.#windowStart = undefined;
    this.#answered = undefined;
  }

  /** A next-page request owns the cursor until it settles. Keep an overdue refresh queued. */
  paging(active: boolean): void {
    this.#paused = active;
    this.#arm();
  }

  /** Drops the planned read; the next `plan()` arms it again. */
  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#due = undefined;
    this.#paused = false;
  }

  /** Pauses the timer while the document is hidden; returns the release, which also stops it. */
  watch(): () => void {
    const arm = () => this.#arm();

    document.addEventListener("visibilitychange", arm);

    return () => {
      document.removeEventListener("visibilitychange", arm);
      this.stop();
    };
  }

  #arm(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;

    if (this.#due === undefined || this.#paused || document.hidden) return;
    this.#timer = setTimeout(() => this.#fire(), Math.max(0, this.#due - this.#clock.now()));
  }

  #fire(): void {
    const now = this.#clock.now();

    if (this.#retryAt !== undefined && now >= this.#retryAt) this.#answered = this.#retryAt;

    if (this.#windowStart !== undefined) this.#attempt++;
    this.#timer = undefined;
    this.#due = undefined;
    this.#lastRun = now;
    this.#run();
  }
}
