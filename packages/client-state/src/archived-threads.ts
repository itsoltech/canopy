import type { ui } from "@canopy/contracts";

export interface ArchivedFilter {
  projectIds: string[];
  workerIds?: string[];
  includeAutoresearch?: boolean;
  query: string;
}

export const archiveKey = (filter: ArchivedFilter) =>
  JSON.stringify([
    [...filter.projectIds].sort(),
    [...(filter.workerIds ?? [])].sort(),
    filter.query.trim().toLowerCase(),
    filter.includeAutoresearch ?? false,
  ]);

export interface ArchivedPageState {
  threads: ui.Thread[];
  sideThreads: ui.Thread[];
  totalCount: number | undefined;
  nextPageToken: string;
  /** `threads` hold a fetched page for this filter (a collapsed section may have only its count). */
  loaded: boolean;
  loading: boolean;
  error: string;
}

/**
 * Whether a live thread update can change the archived list (rows, count, titles, side threads), judged against
 * the index before it. Status and activity of active threads cannot: those updates fetch no archived pages.
 */
export function changesArchived(thread: ui.Thread, known: (id: string) => ui.Thread | undefined): boolean {
  const before = known(thread.id);

  // New, restored from a page that was never loaded, or deleted.
  if (!before || thread.deletedAt) return true;

  if (before.status === "archived" || thread.status === "archived") return true;

  return Boolean(thread.parentThreadId) && known(thread.parentThreadId)?.status === "archived";
}

/** The same judgement for a whole index that replaced `before` (clients that hold the list, not its events). */
export function indexChangesArchived(before: ReadonlyMap<string, ui.Thread>, after: readonly ui.Thread[]): boolean {
  let kept = 0;

  for (const thread of after) {
    const previous = before.get(thread.id);

    if (previous) kept += 1;

    if (previous !== thread && changesArchived(thread, (id) => before.get(id))) return true;
  }

  // A thread left the index (deleted, or its computer unlinked).
  return kept !== before.size;
}

type Load = (
  request: ArchivedFilter & { pageToken: string; countOnly: boolean },
  signal?: AbortSignal,
) => Promise<ui.ListArchivedThreadsResponse>;

const empty = (): ArchivedPageState => ({
  threads: [],
  sideThreads: [],
  totalCount: undefined,
  nextPageToken: "",
  loaded: false,
  loading: false,
  error: "",
});

/** Latest request wins. Live invalidations rebuild the loaded pages using fresh keyset cursors;
 * a collapsed section fetches only its count, and never downloads the archive in the overview.
 * The first page can be prefetched while collapsed (`prefetch`, on intent or idle) and stays as a
 * cache: opening shows it at once, and refetches only when a change (`version`) made it stale. */
export class ArchivedThreadsPager {
  state = empty();
  #epoch = 0;
  #pages = 1;
  #key = "";
  #version: string | undefined;
  #expanded = false;
  /** The cached first page matches the current version (no change since it was fetched). */
  #fresh = false;
  #first: Pick<ArchivedPageState, "threads" | "sideThreads" | "nextPageToken"> | undefined;
  #prefetching: Promise<void> | undefined;
  #controller: AbortController | undefined;
  #filter: ArchivedFilter = { projectIds: [], query: "" };
  constructor(
    private load: Load,
    private changed: (state: ArchivedPageState) => void,
    private saved?: (filter: ArchivedFilter) => ArchivedPageState | undefined,
    private remember?: (filter: ArchivedFilter, state: ArchivedPageState) => void,
    private revision?: () => number,
  ) {}
  #set(change: Partial<ArchivedPageState>) {
    this.state = { ...this.state, ...change };
    this.changed(this.state);
  }

  /** `version` changes whenever the archive may have changed (stream updates, reconnects). */
  async refresh(filter: ArchivedFilter, expanded: boolean, version = ""): Promise<void> {
    const key = archiveKey(filter);

    const filterChanged = key !== this.#key;

    if (filterChanged) {
      this.#key = key;
      this.#pages = 1;
      this.#fresh = false;
      this.#first = undefined;
      this.#prefetching = undefined;
      this.state = this.saved?.(filter) ?? empty();
      // Saved peer rows do not consume the local archive endpoint's keyset pages.
      this.#pages = this.state.loaded
        ? Math.max(1, Math.ceil(this.state.threads.filter((thread) => !thread.nodeId).length / 20))
        : 1;
    }

    const changed = filterChanged || version !== this.#version;

    if (changed) {
      this.#version = version;
      this.#fresh = false;
    }

    const opening = expanded && !this.#expanded;
    const closing = !expanded && this.#expanded;

    if (expanded !== this.#expanded && !this.saved) this.#pages = 1;
    this.#filter = filter;
    this.#expanded = expanded;

    // Collapsed: keep only the first page as the cache for the next opening.
    if (closing && this.#first && !this.saved) this.#set({ ...this.#first });

    if (!changed && !opening && this.state.totalCount !== undefined && !this.state.error) {
      // Nothing changed since the count / pages (a settings write re-ran the caller): no request, and
      // closing drops a pending "load more".
      if (closing) {
        this.#abort();
        this.#epoch += 1;
        this.#set({ loading: false });
      }

      return;
    }

    if (opening && !changed) {
      if (this.#prefetching) {
        const epoch = this.#epoch;
        await this.#prefetching;

        if (epoch !== this.#epoch) return; // a newer request owns the state
      }

      if (this.#fresh) return;
    }

    this.#abort();
    const controller = new AbortController();
    this.#controller = controller;
    const epoch = ++this.#epoch;
    this.#set({ loading: true, error: "" });

    if (expanded) return this.#loadPages(epoch, this.#pages, false, controller.signal);

    try {
      const page = await this.load({ ...filter, pageToken: "", countOnly: true }, controller.signal);

      if (epoch === this.#epoch) this.#set({ totalCount: page.totalCount, loading: false });
    } catch (cause) {
      if (epoch === this.#epoch) this.#set({ loading: false, error: message(cause) });
    }
  }

  /** Warm the first page while collapsed (hover, focus, idle): cheap, once per change, errors stay quiet. */
  prefetch(): void {
    if (this.#expanded || !this.#key || this.#fresh || this.#prefetching || this.state.totalCount === 0) return;
    this.#abort();
    const controller = new AbortController();
    this.#controller = controller;
    const epoch = ++this.#epoch;
    this.#set({ loading: true });

    const run = this.#loadPages(epoch, this.saved ? this.#pages : 1, true, controller.signal).finally(() => {
      if (this.#prefetching === run) this.#prefetching = undefined;
    });

    this.#prefetching = run;
  }

  async more(): Promise<void> {
    if (!this.#expanded || this.state.loading || !this.state.nextPageToken) return;
    this.state = this.saved?.(this.#filter) ?? this.state;
    this.#abort();
    const controller = new AbortController();
    this.#controller = controller;
    const epoch = ++this.#epoch;
    const revision = this.revision?.();
    this.#set({ loading: true, error: "" });

    try {
      const page = await this.load(
        { ...this.#filter, pageToken: this.state.nextPageToken, countOnly: false },
        controller.signal,
      );

      if (!this.#current(epoch, revision)) return;
      this.#pages += 1;
      this.#set({
        threads: unique([...this.state.threads, ...page.threads]),
        sideThreads: unique([...this.state.sideThreads, ...page.sideThreads]),
        totalCount: page.totalCount,
        nextPageToken: page.nextPageToken,
        loading: false,
      });
      this.remember?.(this.#filter, this.state);
    } catch (cause) {
      if (epoch === this.#epoch) this.#set({ loading: false, error: message(cause) });
    }
  }

  dispose() {
    // A retained screen may resume with the same version and a saved count. Retry interrupted work.
    if (this.state.loading) this.#version = undefined;
    this.#prefetching = undefined;
    this.#abort();
    this.#epoch += 1;
  }

  #abort() {
    this.#controller?.abort();
    this.#controller = undefined;
  }

  async #loadPages(epoch: number, pages: number, quiet = false, signal?: AbortSignal): Promise<void> {
    const revision = this.revision?.();

    try {
      const threads: ui.Thread[] = [];
      const sideThreads: ui.Thread[] = [];
      let pageToken = "";
      let first = this.#first;

      for (let i = 0; i < pages; i++) {
        const page = await this.load({ ...this.#filter, pageToken, countOnly: false }, signal);

        if (!this.#current(epoch, revision)) return;

        if (i === 0)
          first = { threads: page.threads, sideThreads: page.sideThreads, nextPageToken: page.nextPageToken };
        threads.push(...page.threads);
        sideThreads.push(...page.sideThreads);
        pageToken = page.nextPageToken;

        if (!pageToken || i === pages - 1) {
          this.#first = first;
          this.#fresh = true;
          this.#set({
            threads: unique(threads),
            sideThreads: unique(sideThreads),
            totalCount: page.totalCount,
            nextPageToken: pageToken,
            loaded: true,
            loading: false,
          });
          this.remember?.(this.#filter, this.state);

          return;
        }
      }
    } catch (cause) {
      if (epoch === this.#epoch) this.#set({ loading: false, error: quiet ? this.state.error : message(cause) });
    }
  }

  #current(epoch: number, revision: number | undefined) {
    if (epoch !== this.#epoch) return false;

    if (revision !== this.revision?.()) {
      this.#set({ loading: false });

      return false;
    }

    return true;
  }
}

const unique = (threads: ui.Thread[]) => [...new Map(threads.map((t) => [t.id, t])).values()];
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "Could not load archived threads.");
