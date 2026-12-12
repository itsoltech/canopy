import { untrack } from "svelte";
import { HttpError } from "#lib/shared/http.ts";
import { FeedCache, filterSignature, sourceReadable, type PageAccess } from "./feed-cache.ts";
import type { FilterStore } from "./feed-filters.ts";
import { feedFreshness, FeedSchedule, feedSignal, NO_FRESHNESS, type FeedFreshness } from "./feed-schedule.ts";
import type { SourceStatus } from "./source-groups.ts";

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

/** What a read asks of the gateway beyond the filters. */
export interface LoadRequest {
  /** The owner asked for a fresh read: the gateway skips its cached answer. */
  refresh: boolean;
  /** Only these sources are read again; none means all. A loader drops them for a gateway that can't select. */
  sourceIds: readonly string[];
}

export interface TrackedFeedOptions<Row, Source, Filters> {
  initial: Filters;
  /** Discard data that needs a fresh read when the last view closes. */
  onrelease?: () => void;
  load: (
    filters: Filters,
    cursor: string,
    signal: AbortSignal,
    request: LoadRequest,
  ) => Promise<TrackedPage<Row, Source>>;
  sourceKey: (source: Source) => string;
  /** Filters the user types: a change waits until typing pauses. */
  typed?: readonly (keyof Filters)[];
  /** Filters applied to loaded rows only: a change reads nothing. */
  local?: readonly (keyof Filters)[];
  /** Forgets what callers kept about the rows when the gateway scope changes. */
  onreset?: () => void;
  /** How a source answered: freshness, automatic re-reads and the cache's access check read it. */
  sourceStatus?: (source: Source) => SourceStatus | undefined;
  /** Whether a loaded row passes the filters, as far as the row can tell: shown rows narrow before the answer. */
  matches?: (row: Row, filters: Filters) => boolean;
  /** A row's identity: a read nobody asked for then keeps the pages loaded after the first one. */
  rowKey?: (row: Row) => string;
  /** Where the filters are kept between visits, by gateway scope. */
  store?: FilterStore<Filters>;
}

/** A read that failed while rows stay shown. */
export interface FeedError {
  /** Written for the user; empty when the failure gave no reason. */
  message: string;
  at: number;
}

interface ReadRequest {
  /** The owner started it (Refresh, Retry). */
  manual?: boolean;
  sourceIds?: readonly string[];
  /** An expired cursor (HTTP 409) is read once more. */
  retry?: boolean;
  /** The snapshot the loaded pages came from is gone (HTTP 409): none of its later pages are kept. */
  restart?: boolean;
}

const TYPING_MS = 250;

/** A window focus reloads a list read at least this long ago (ms). */
const FOCUS_AFTER_MS = 30_000;

/** Every feed, so a change of gateway scope clears them all. */
const feeds = new Set<{ reset(): void; restore(): void }>();

/** The gateway scope the feeds read: unknown until the gateway says, "" while it confirms none (no reads then). */
let feedScope: string | undefined;

const held = () => feedScope === "";

/** Clears every feed: the gateway or its pairing changed, so its rows, cursors and filters no longer apply. */
export function resetTrackedFeeds(): void {
  for (const feed of feeds) feed.reset();
}

/**
 * Follows the gateway's preferences scope. Losing it clears every feed and holds their reads; any other scope, also
 * the same one again after none, clears them and reads the first page of each feed in use. The first scope keeps
 * them and applies the filters saved for it.
 */
export function setTrackedScope(scope: string): void {
  if (scope === feedScope) return;
  const first = feedScope === undefined;
  feedScope = scope;

  if (!first || !scope) resetTrackedFeeds();
  else for (const feed of feeds) feed.restore();
}

/** One entry per key; the next page's entry replaces an earlier one in place. */

const mergeBy = <T>(old: readonly T[], next: readonly T[], key: (value: T) => string) => [
  ...new Map([...old, ...next].map((value) => [key(value), value])).values(),
];

const userMessage = (cause: unknown) => (cause instanceof HttpError && cause.status < 500 ? cause.message : "");
const statusOf = (cause: unknown) => (cause instanceof HttpError ? cause.status : 0);

/**
 * A list read page by page from the BFF (`/api/pull-requests`, `/api/issues`). It loads while a component uses it,
 * cancels a read the next one replaces, and starts again from the first page when the BFF reports an expired cursor
 * (HTTP 409). A window focus reloads it while it is used, and it reads again on its own while the gateway is still
 * reading or after a rate limit ends (`FeedSchedule`).
 *
 * A filter change shows the first page kept for those filters at once (`FeedCache`), or narrows the loaded rows with
 * `matches` until the answer arrives (`pending`). An answer for filters or a scope that changed meanwhile is dropped.
 */
export class TrackedFeed<Row, Source, Filters extends object> {
  rows = $state.raw<readonly Row[]>([]);
  sources = $state.raw<readonly Source[]>([]);
  homes = $state.raw<readonly TrackedHome[]>([]);
  /** `error` only with no rows to show; a failed read over shown rows sets `lastError` instead. */
  status = $state<TrackedStatus>("idle");
  /** The failure of a read with no rows, written for the user; empty when it gave no reason. */
  error = $state("");
  nextCursor = $state("");
  loadingMore = $state(false);
  /** A read runs while rows stay shown. */
  refreshing = $state(false);
  /** The filters changed and the gateway has not answered: the rows are a guess, an empty list means nothing yet. */
  pending = $state(false);
  /** The running read was started by the owner (Refresh, Retry). */
  manual = $state(false);
  freshness = $state.raw<FeedFreshness>(NO_FRESHNESS);
  lastError = $state.raw<FeedError>();
  filters: Filters;
  readonly #options: TrackedFeedOptions<Row, Source, Filters>;
  readonly #cache = new FeedCache<TrackedPage<Row, Source>>();
  readonly #schedule = new FeedSchedule(() => this.#silent());
  /** The rows the gateway sent, before `matches` narrows them for a pending change. */
  #base: readonly Row[] = [];
  /** How many of them the first page gave; 0 while they belong to other filters. */
  #head = 0;
  /** Counts filter and scope changes: an answer from before one writes nothing. */
  #epoch = 0;
  /** The filters came from storage and no read confirmed them yet. */
  #restored = false;
  #users = 0;
  #controller: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stale = true;
  #loadedAt = 0;
  #detach: (() => void) | undefined;

  constructor(options: TrackedFeedOptions<Row, Source, Filters>) {
    this.#options = options;
    this.filters = $state.raw(this.#saved());
    this.#restored = this.filters !== options.initial;
    feeds.add(this);
  }

  /** A read runs while rows stay shown: a refresh, a silent re-read or the answer to a filter change. */
  get syncing(): boolean {
    return this.refreshing || (this.freshness.refreshing && !this.lastError);
  }

  /** Keeps the list loaded until the returned release; call it from an effect. */
  use(): () => void {
    untrack(() => {
      if (this.#users++ > 0) return;
      const release = [this.#watchFocus(), this.#schedule.watch()];
      this.#detach = () => release.forEach((stop) => stop());

      if (this.#outdated() || this.status !== "ready") void this.#read();
      else this.#schedule.plan(feedSignal(this.#statuses()));
    });
    let released = false;

    return () => {
      if (released) return;
      released = true;

      if (--this.#users > 0) return;
      this.#detach?.();
      this.#detach = undefined;
      clearTimeout(this.#timer);

      if (this.#controller || this.#options.onrelease) this.#stale = true;
      this.#options.onrelease?.();
      this.#abort();
    };
  }

  /**
   * Changes filters. `persist: false` keeps the saved filters as they are: a link that widens the list to show its
   * target must not replace the owner's view.
   */
  setFilters(next: Partial<Filters>, { persist = true }: { persist?: boolean } = {}): void {
    const keys: (keyof Filters)[] = [];

    for (const key in next) if (!Object.is(next[key], this.filters[key])) keys.push(key);

    if (!keys.length) return;
    this.filters = { ...this.filters, ...next };

    if (persist && feedScope) this.#options.store?.write(feedScope, this.filters);

    if (keys.every((key) => this.#options.local?.includes(key))) return;
    clearTimeout(this.#timer);
    this.#retarget();

    if (!this.#users) return this.#abort();

    if (keys.some((key) => this.#options.typed?.includes(key))) {
      this.#abort();
      this.#timer = setTimeout(() => void this.#read(), TYPING_MS);
    } else void this.#read();
  }

  /** Forgets the rows, the cursor and the cache; a used feed reads its first page again unless reads are held. */
  reset(): void {
    clearTimeout(this.#timer);
    this.#abort();
    this.#schedule.stop();
    this.#schedule.restart();
    this.#cache.clear();
    this.rows = this.#base = [];
    this.sources = [];
    this.homes = [];
    this.nextCursor = "";
    this.error = "";
    this.lastError = undefined;
    this.status = "idle";
    this.pending = false;
    this.freshness = NO_FRESHNESS;
    this.filters = this.#saved();
    this.#restored = this.filters !== this.#options.initial;
    this.#head = 0;
    this.#epoch++;
    this.#stale = true;
    this.#loadedAt = 0;
    this.#options.onreset?.();

    if (this.#users) void this.#read();
  }

  /** Applies the filters saved for the scope the gateway just named, unless the owner already changed them. */
  restore(): void {
    if (this.filters !== this.#options.initial) return;
    const saved = this.#saved();

    if (saved === this.#options.initial) return;
    this.#restored = true;
    this.setFilters(saved, { persist: false });
  }

  /** Reads the first page again for the owner, past the gateway's cached answer. */
  async refresh(retry = true): Promise<void> {
    this.#schedule.restart();
    await this.#read({ manual: true, retry });
  }

  /** Reads these sources again for the owner; none reads them all. */
  async retry(sourceIds: readonly string[] = []): Promise<void> {
    this.#schedule.restart();
    await this.#read({ manual: true, sourceIds });
  }

  /** Reads the next page. An expired cursor starts the list again from the first page. */
  async more(): Promise<void> {
    if (!this.nextCursor || this.pending || held()) return;

    if (this.#controller) {
      // A click during a background read belongs to its new cursor.
      if (this.refreshing) this.loadingMore = true;

      return;
    }

    this.#schedule.paging(true);
    const controller = this.#start();
    const { filters, nextCursor } = this;
    const current = this.#guard(controller);
    this.loadingMore = true;

    try {
      const page = await this.#options.load(filters, nextCursor, controller.signal, { refresh: false, sourceIds: [] });

      if (!current()) return;
      const { rowKey } = this.#options;
      // After a re-read kept later rows, the new snapshot's next page may list some of them again.
      this.rows = this.#base = rowKey ? mergeBy(this.#base, page.items, rowKey) : [...this.#base, ...page.items];
      this.sources = mergeBy(this.sources, page.sources, this.#options.sourceKey);
      this.homes = mergeBy(this.homes, page.homes, (home) => home.homeId);
      this.nextCursor = page.nextCursor;
      this.lastError = undefined;
    } catch (cause) {
      if (!current()) return;
      this.#finish(controller);

      // The restart is the one retry: a second expired cursor shows as an error.
      if (statusOf(cause) === 409) return await this.#read({ retry: false, restart: true });
      this.lastError = { message: userMessage(cause), at: Date.now() };
    } finally {
      if (current()) this.#finish(controller);

      if (!this.#controller) this.#schedule.paging(false);
    }
  }

  /** Reads the first page. One expired cursor (HTTP 409) is retried once before it shows as an error. */
  async #read({ manual = false, sourceIds = [], retry = true, restart = false }: ReadRequest = {}): Promise<void> {
    clearTimeout(this.#timer);

    // No gateway scope: the next one reads the list (`setTrackedScope`).
    if (held()) return this.#abort();

    const controller = this.#start();
    const current = this.#guard(controller);
    const signature = this.#signature();
    this.#stale = false;
    this.#schedule.stop();
    this.refreshing = this.rows.length > 0;
    this.manual = manual;

    if (!this.refreshing) this.status = "loading";

    try {
      const page = await this.#options.load(this.filters, "", controller.signal, { refresh: manual, sourceIds });

      if (current()) this.#accept(page, signature, !manual && !restart);
    } catch (cause) {
      if (!current()) return;
      this.#finish(controller);

      if (retry && statusOf(cause) === 409) return await this.#read({ manual, sourceIds, retry: false, restart: true });

      // Saved filters name something this gateway no longer has: the defaults replace them.
      if (this.#restored && statusOf(cause) === 400) return await this.#forget();
      this.#fail(cause);

      if (this.#users && this.rows.length) this.#schedule.plan(feedSignal(this.#statuses()));
    } finally {
      const queued = current() && this.loadingMore;
      this.#finish(controller);

      if (queued) await this.more();
    }
  }

  /**
   * Shows a first page. A read nobody asked for keeps the later pages already loaded (`rowKey`) while every source
   * and computer they came from still answers with access; a lost or denied one drops them. Paging always goes on
   * from the new page's cursor.
   */
  #accept(page: TrackedPage<Row, Source>, signature: string, keepLater: boolean): void {
    const { rowKey, sourceKey } = this.#options;
    const access = this.#access(page);
    const loadedAt = Date.now();
    const lost = this.#cache.set(signature, page, access, loadedAt);
    const kept = keepLater && !lost && !!rowKey && this.#head > 0 && this.#provenBy(page, access);
    const later = kept ? this.#base.slice(this.#head) : [];

    if (later.length && rowKey) {
      const fresh = new Set(page.items.map(rowKey));
      this.#base = [...page.items, ...later.filter((row) => !fresh.has(rowKey(row)))];
      this.sources = mergeBy(this.sources, page.sources, sourceKey);
      this.homes = mergeBy(this.homes, page.homes, (home) => home.homeId);
    } else {
      this.#base = page.items;
      this.sources = page.sources;
      this.homes = page.homes;
    }

    this.nextCursor = page.nextCursor;
    this.#head = page.items.length;
    this.#loadedAt = loadedAt;
    this.#restored = false;
    this.#show(this.#loadedAt);
    this.#schedule.plan(feedSignal(this.#statuses()));
  }

  /**
   * Whether the new first page still lists, with access, every source and computer the shown rows may have come
   * from: each one that was readable before.
   */
  #provenBy(page: TrackedPage<Row, Source>, access: PageAccess): boolean {
    const { sourceKey, sourceStatus } = this.#options;
    const ready = new Set(page.homes.flatMap((home) => (home.state === "ready" ? [home.homeId] : [])));

    return (
      this.sources.every(
        (source) => !sourceReadable(sourceStatus?.(source)) || access.get(`source\n${sourceKey(source)}`) === true,
      ) && this.homes.every((home) => home.state !== "ready" || ready.has(home.homeId))
    );
  }

  #show(loadedAt: number): void {
    this.rows = this.#base;
    this.error = "";
    this.lastError = undefined;
    this.pending = false;
    this.freshness = feedFreshness(this.#statuses(), loadedAt);
    this.status = !this.rows.length && this.freshness.refreshing ? "loading" : "ready";
  }

  #fail(cause: unknown): void {
    this.pending = false;
    this.#stale = true;

    if (this.rows.length) {
      this.lastError = { message: userMessage(cause), at: Date.now() };

      return;
    }

    this.error = userMessage(cause);
    this.status = "error";
  }

  /** The filters changed: the cursor and the shown rows belong to the old ones. */
  #retarget(): void {
    const { matches } = this.#options;
    // No page of the old filters may follow, even while typing pauses.
    this.nextCursor = "";
    this.lastError = undefined;
    this.#stale = true;
    this.#epoch++;
    this.#schedule.stop();
    this.#schedule.restart();
    const cached = this.#cache.get(this.#signature());

    if (cached) {
      this.#base = cached.page.items;
      this.#head = cached.page.items.length;
      this.sources = cached.page.sources;
      this.homes = cached.page.homes;
      this.nextCursor = cached.page.nextCursor;
      this.#show(cached.loadedAt);

      return;
    }

    this.#head = 0;
    this.pending = true;

    if (matches) this.rows = this.#base.filter((row) => matches(row, this.filters));

    if (!this.rows.length) this.status = "loading";
  }

  async #forget(): Promise<void> {
    this.#restored = false;

    if (feedScope) this.#options.store?.clear(feedScope);
    this.filters = this.#options.initial;
    this.#retarget();
    await this.#read();
  }

  #saved(): Filters {
    const { store, initial } = this.#options;
    const saved = feedScope && store ? store.read(feedScope) : initial;
    let same = true;

    for (const key in initial) same &&= Object.is(saved[key], initial[key]);

    return same ? initial : saved;
  }

  #signature(): string {
    return filterSignature(this.filters, this.#options.local);
  }

  #statuses(): (SourceStatus | undefined)[] {
    const { sourceStatus } = this.#options;

    return sourceStatus ? this.sources.map(sourceStatus) : [];
  }

  #access(page: TrackedPage<Row, Source>): PageAccess {
    const { sourceKey, sourceStatus } = this.#options;
    const access = new Map<string, boolean>();

    for (const home of page.homes) access.set(`home\n${home.homeId}`, true);

    for (const source of page.sources) {
      access.set(`source\n${sourceKey(source)}`, sourceReadable(sourceStatus?.(source)));
    }

    return access;
  }

  /** Whether an answer still belongs: its read was not replaced and neither the filters nor the scope changed. */
  #guard(controller: AbortController): () => boolean {
    const epoch = this.#epoch;

    return () => !controller.signal.aborted && this.#controller === controller && epoch === this.#epoch;
  }

  /** A read nobody asked for; it waits its turn behind one that runs. */
  #silent(): void {
    if (this.#users && !this.#controller && !this.pending) void this.#read();
  }

  #start() {
    this.#abort();

    return (this.#controller = new AbortController());
  }

  #finish(controller: AbortController) {
    if (this.#controller !== controller) return;
    this.#controller = undefined;
    this.refreshing = false;
    this.manual = false;
    this.loadingMore = false;
  }

  #abort() {
    const controller = this.#controller;
    this.#controller = undefined;
    controller?.abort();
    this.refreshing = false;
    this.manual = false;
    this.loadingMore = false;

    if (this.status === "loading") this.status = "idle";
  }

  #outdated() {
    return this.#stale || Date.now() - this.#loadedAt >= FOCUS_AFTER_MS;
  }

  #watchFocus() {
    const reload = () => {
      if (document.visibilityState !== "visible" || this.#controller) return;

      if (this.#outdated()) void this.#read();
    };

    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", reload);

    return () => {
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", reload);
    };
  }
}
