import { untrack } from "svelte";
import { HttpError } from "#lib/shared/http.ts";

export type HomeState = "ready" | "offline" | "unsupported" | "unavailable";

/** A gateway the list reads: this one (`homeId` "") or a linked computer. */
export interface TrackedHome {
  homeId: string;
  label: string;
  state: HomeState;
  detail?: string;
}

export interface TrackedPage<Row, Source> {
  items: Row[];
  sources: Source[];
  homes: TrackedHome[];
  nextCursor: string;
}

export type TrackedStatus = "idle" | "loading" | "ready" | "error";

export interface TrackedFeedOptions<Row, Source, Filters> {
  initial: Filters;
  load: (filters: Filters, cursor: string, signal: AbortSignal) => Promise<TrackedPage<Row, Source>>;
  sourceKey: (source: Source) => string;
  /** Filters the user types: a change waits until typing pauses. */
  typed?: readonly (keyof Filters)[];
  /** Filters applied to loaded rows only: a change reads nothing. */
  local?: readonly (keyof Filters)[];
  /** Forgets what callers kept about the rows when the gateway scope changes. */
  onreset?: () => void;
}

const TYPING_MS = 250;

/** A window focus reloads a list read at least this long ago (ms). */
const FOCUS_AFTER_MS = 30_000;

/** Every feed, so a change of gateway scope clears them all. */
const feeds = new Set<{ reset(): void }>();

/** The gateway scope the feeds read: unknown until the gateway says, "" while it confirms none (no reads then). */
let feedScope: string | undefined;

const held = () => feedScope === "";

/** Clears every feed: the gateway or its pairing changed, so its rows, cursors and filters no longer apply. */
export function resetTrackedFeeds(): void {
  for (const feed of feeds) feed.reset();
}

/**
 * Follows the gateway's preferences scope. Losing it clears every feed and holds their reads; any other scope, also
 * the same one again after none, clears them and reads the first page of each feed in use. The first scope keeps them.
 */
export function setTrackedScope(scope: string): void {
  if (scope === feedScope) return;
  const first = feedScope === undefined;
  feedScope = scope;

  if (!first || !scope) resetTrackedFeeds();
}

/** One entry per key; the next page's entry replaces an earlier one in place. */

const mergeBy = <T>(old: readonly T[], next: readonly T[], key: (value: T) => string) => [
  ...new Map([...old, ...next].map((value) => [key(value), value])).values(),
];

/**
 * A list read page by page from the BFF (`/api/pull-requests`, `/api/issues`). It loads while a component uses it,
 * cancels a read the next one replaces, and starts again from the first page when the BFF reports an expired cursor
 * (HTTP 409). A window focus reloads it while it is used.
 */
export class TrackedFeed<Row, Source, Filters extends object> {
  rows = $state.raw<readonly Row[]>([]);
  sources = $state.raw<readonly Source[]>([]);
  homes = $state.raw<readonly TrackedHome[]>([]);
  status = $state<TrackedStatus>("idle");
  /** The last failure, written for the user; empty when it gave no reason. */
  error = $state("");
  nextCursor = $state("");
  loadingMore = $state(false);
  /** A reload runs while the rows of the last one stay shown. */
  refreshing = $state(false);
  filters: Filters;
  readonly #options: TrackedFeedOptions<Row, Source, Filters>;
  #users = 0;
  #controller: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stale = true;
  #loadedAt = 0;
  #detach: (() => void) | undefined;

  constructor(options: TrackedFeedOptions<Row, Source, Filters>) {
    this.#options = options;
    this.filters = $state.raw(options.initial);
    feeds.add(this);
  }

  /** Keeps the list loaded until the returned release; call it from an effect. */
  use(): () => void {
    untrack(() => {
      if (this.#users++ > 0) return;
      this.#detach = this.#watchFocus();

      if (this.#outdated() || this.status !== "ready") void this.refresh();
    });
    let released = false;

    return () => {
      if (released) return;
      released = true;

      if (--this.#users > 0) return;
      this.#detach?.();
      this.#detach = undefined;
      clearTimeout(this.#timer);

      if (this.#controller) this.#stale = true;
      this.#abort();
    };
  }

  setFilters(next: Partial<Filters>): void {
    const keys: (keyof Filters)[] = [];

    for (const key in next) if (!Object.is(next[key], this.filters[key])) keys.push(key);

    if (!keys.length) return;
    this.filters = { ...this.filters, ...next };

    if (keys.every((key) => this.#options.local?.includes(key))) return;
    clearTimeout(this.#timer);
    // The cursor belongs to the old filters: no page of them may follow, even while typing pauses.
    this.nextCursor = "";
    this.#stale = true;

    if (!this.#users) return this.#abort();

    if (keys.some((key) => this.#options.typed?.includes(key))) {
      this.#abort();
      this.#timer = setTimeout(() => void this.refresh(), TYPING_MS);
    } else void this.refresh();
  }

  /** Forgets the rows, the cursor and the filters; a used feed reads its first page again unless reads are held. */
  reset(): void {
    clearTimeout(this.#timer);
    this.#abort();
    this.rows = [];
    this.sources = [];
    this.homes = [];
    this.nextCursor = "";
    this.error = "";
    this.status = "idle";
    this.filters = this.#options.initial;
    this.#stale = true;
    this.#loadedAt = 0;
    this.#options.onreset?.();

    if (this.#users) void this.refresh();
  }

  /** Reads the first page again. One expired cursor (HTTP 409) is retried once before it shows as an error. */
  async refresh(retry = true): Promise<void> {
    clearTimeout(this.#timer);

    // No gateway scope: the next one reads the list (`setTrackedScope`).
    if (held()) return this.#abort();

    const controller = this.#start();
    this.#stale = false;
    this.refreshing = this.rows.length > 0;

    if (!this.refreshing) this.status = "loading";

    try {
      const page = await this.#options.load(this.filters, "", controller.signal);

      if (controller.signal.aborted) return;
      this.rows = page.items;
      this.sources = page.sources;
      this.homes = page.homes;
      this.nextCursor = page.nextCursor;
      this.error = "";
      this.status = "ready";
      this.#loadedAt = Date.now();
    } catch (cause) {
      if (controller.signal.aborted) return;

      if (retry && cause instanceof HttpError && cause.status === 409) {
        this.#finish(controller);

        return await this.refresh(false);
      }

      this.error = cause instanceof HttpError && cause.status < 500 ? cause.message : "";
      this.status = "error";
      this.#stale = true;
    } finally {
      this.#finish(controller);
    }
  }

  /** Reads the next page. An expired cursor starts the list again from the first page. */
  async more(): Promise<void> {
    if (!this.nextCursor || this.#controller || held()) return;
    const controller = this.#start();
    const { filters, nextCursor } = this;
    this.loadingMore = true;

    try {
      const page = await this.#options.load(filters, nextCursor, controller.signal);

      if (controller.signal.aborted) return;
      this.rows = [...this.rows, ...page.items];
      this.sources = mergeBy(this.sources, page.sources, this.#options.sourceKey);
      this.homes = mergeBy(this.homes, page.homes, (home) => home.homeId);
      this.nextCursor = page.nextCursor;
      this.error = "";
      this.status = "ready";
    } catch (cause) {
      if (controller.signal.aborted) return;
      this.#finish(controller);

      // The restart is the one retry: a second expired cursor shows as an error.
      if (cause instanceof HttpError && cause.status === 409) return await this.refresh(false);
      this.error = cause instanceof HttpError && cause.status < 500 ? cause.message : "";
      this.status = "error";
    } finally {
      this.#finish(controller);
    }
  }

  #start() {
    this.#abort();

    return (this.#controller = new AbortController());
  }

  #finish(controller: AbortController) {
    if (this.#controller !== controller) return;
    this.#controller = undefined;
    this.refreshing = false;
    this.loadingMore = false;
  }

  #abort() {
    const controller = this.#controller;
    this.#controller = undefined;
    controller?.abort();
    this.refreshing = false;
    this.loadingMore = false;

    if (this.status === "loading") this.status = "idle";
  }

  #outdated() {
    return this.#stale || Date.now() - this.#loadedAt >= FOCUS_AFTER_MS;
  }

  #watchFocus() {
    const reload = () => {
      if (document.visibilityState !== "visible" || this.#controller) return;

      if (this.#outdated()) void this.refresh();
    };

    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", reload);

    return () => {
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", reload);
    };
  }
}
