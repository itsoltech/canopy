import { create, equals } from "@bufbuild/protobuf";
import { applyRoomActivity } from "@canopy/client-state/room-activity";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";

export interface RoomHistorySnapshot {
  view?: ui.BotRoomView | undefined;
  error: string;
  loading: boolean;
}

export interface RoomHistorySource {
  read(before: bigint | undefined, signal: AbortSignal): Promise<ui.BotRoomView>;
  activity(signal: AbortSignal): Promise<ui.GetBotRoomActivityResponse>;
}

const lostAccess = [Code.Unauthenticated, Code.PermissionDenied, Code.NotFound];

/** Newest page first in `older`'s reverse; later pages replace an item with the same ID. */
function combine(newest: ui.BotRoomView, older: ui.BotRoomView[]) {
  const oldest = older.at(-1);

  if (!oldest) return newest;
  const ordered = [...older].reverse().concat(newest);

  function merge<T extends { id: string }>(select: (page: ui.BotRoomView) => T[]) {
    return [...new Map(ordered.flatMap(select).map((item) => [item.id, item])).values()];
  }

  return create(ui.BotRoomViewSchema, {
    room: newest.room,
    entries: merge((page) => page.entries),
    assignments: merge((page) => page.assignments),
    discussions: merge((page) => page.discussions),
    findings: merge((page) => page.findings),
    nextBeforeSequence: oldest.nextBeforeSequence,
  });
}

/** Same refresh, paging and fencing rules as the web room history. Each pairing and room owns one store. */
export class RoomHistoryStore {
  #state: RoomHistorySnapshot = { error: "", loading: false };
  #generation = 0;
  #reading = false;
  #pending: Promise<void> | undefined;
  #lifetime = new AbortController();
  /** Set when an older gateway lacks the activity read; full reads still follow the room. */
  activityUnavailable = false;

  constructor(
    readonly source: RoomHistorySource,
    readonly publish: (state: RoomHistorySnapshot) => void,
    readonly lost: (cause: ConnectError) => void,
  ) {}

  get state() {
    return this.#state;
  }

  get reading() {
    return this.#reading;
  }

  #set(next: Partial<RoomHistorySnapshot>) {
    if (this.#lifetime.signal.aborted) return;
    const merged: RoomHistorySnapshot = { ...this.#state, ...next };

    if (
      merged.view === this.#state.view &&
      merged.error === this.#state.error &&
      merged.loading === this.#state.loading
    )
      return;
    this.#state = merged;
    this.publish(this.#state);
  }

  #sameView(next: ui.BotRoomView): boolean {
    const prev = this.#state.view;

    return Boolean(prev && equals(ui.BotRoomViewSchema, prev, next));
  }

  #current(generation: number) {
    return generation === this.#generation && !this.#lifetime.signal.aborted;
  }

  /** Access ended: drop the view now and fence every read that started before, even if later reads fail. */
  #lose(problem: ConnectError) {
    this.#generation++;
    this.#reading = false;
    this.#set({ view: undefined, loading: false, error: problem.rawMessage || "This group is no longer available." });
    this.lost(problem);
  }

  /** Wait for the full read in flight, if any, so a follow-up starts from its result. */
  async #settled() {
    while (this.#reading && !this.#lifetime.signal.aborted) {
      const pending = this.#pending;

      if (!pending) return;
      await pending;

      // A read superseded by a mutation no longer owns the loading flag.
      if (pending === this.#pending) return;
    }
  }

  /** Joins the full read in flight instead of starting another one. */
  refresh(older = false, target?: string, head?: ui.BotRoomView): Promise<void> {
    if (this.#lifetime.signal.aborted) return Promise.resolve();

    if (this.#reading) return this.#pending ?? Promise.resolve();
    const run = this.#read(older, target, head);
    this.#pending = run;

    return run;
  }

  /** Load the page before the oldest loaded entry, after a poll in flight has finished. */
  async earlier() {
    await this.#settled();
    await this.refresh(true);
  }

  async #read(older: boolean, target: string | undefined, head: ui.BotRoomView | undefined) {
    this.#reading = true;
    // Silent background polls avoid toggling loading on/off when a view is already shown.
    const showLoading = !this.#state.view || older || Boolean(target);

    if (showLoading) this.#set({ loading: true });
    const generation = ++this.#generation;
    const signal = this.#lifetime.signal;

    try {
      const latest = head ?? (await this.source.read(undefined, signal));

      if (!this.#current(generation)) return;
      const view = this.#state.view;

      if (view && view.room?.epoch !== latest.room?.epoch) {
        this.#set({ view: latest, error: "", loading: false });

        return;
      }

      const cursorBeforeLoad = view?.nextBeforeSequence;
      const through = older && cursorBeforeLoad !== undefined ? cursorBeforeLoad - 1n : view?.entries[0]?.sequence;
      const pages: ui.BotRoomView[] = [];
      let page = latest;
      let looking = !!target;

      while (page.nextBeforeSequence !== undefined) {
        const cursor = page.nextBeforeSequence;

        if (looking && page.entries.some((entry) => entry.id === target)) looking = false;

        if (!looking && (through === undefined || cursor <= through)) break;
        page = await this.source.read(cursor, signal);

        if (!this.#current(generation)) return;

        // A reset or membership change between pages starts the conversation again at its newest page.
        if (page.room?.epoch !== latest.room?.epoch) {
          const fresh = await this.source.read(undefined, signal);

          if (this.#current(generation)) this.#set({ view: fresh, error: "", loading: false });

          return;
        }

        pages.push(page);

        if (page.nextBeforeSequence !== undefined && page.nextBeforeSequence >= cursor) break;
      }

      const combined = combine(latest, pages);
      const next: Partial<RoomHistorySnapshot> = { error: "", loading: false };

      if (!this.#sameView(combined)) next.view = combined;
      this.#set(next);
    } catch (cause) {
      if (!this.#current(generation)) return;
      const problem = ConnectError.from(cause);

      if (lostAccess.includes(problem.code)) this.#lose(problem);
      else {
        this.#set({
          ...(head && { view: head }),
          error: "Could not load this group. Check the connection and try again.",
          loading: false,
        });
      }
    } finally {
      if (this.#current(generation)) {
        this.#reading = false;
        this.#set({ loading: false });
      }
    }
  }

  /** Load pages until the entry is in the view. False when it is no longer in this room epoch. */
  async reveal(entryId: string) {
    const has = () => !!this.#state.view?.entries.some((entry) => entry.id === entryId);

    if (has()) return true;
    await this.#settled();

    if (has()) return true;
    await this.refresh(false, entryId);

    return has();
  }

  /** A mutation result supersedes reads that started before it, including their late replies. */
  apply(view: ui.BotRoomView) {
    if (this.#lifetime.signal.aborted) return;
    this.#generation++;
    this.#reading = false;
    const previous = this.#state.view;
    const earliest = previous?.entries[0];
    // Drop previously loaded material previews immediately, then restore the older pages from fresh reads.
    this.#set({ view, loading: false, error: "" });

    if (
      previous?.room?.epoch === view.room?.epoch &&
      earliest &&
      view.nextBeforeSequence !== undefined &&
      earliest.sequence < view.nextBeforeSequence
    ) {
      void this.refresh(false, earliest.id, view);
    }
  }

  /** Patch running stages, or reread the room when the light snapshot disagrees with the view. */
  async refreshActivity() {
    const view = this.#state.view;
    const generation = this.#generation;

    if (!view || this.#reading || this.#state.error || this.activityUnavailable) return;

    try {
      const live = await this.source.activity(this.#lifetime.signal);

      if (!this.#current(generation) || this.#state.view !== view) return;

      const current = applyRoomActivity(view, live);

      if (!current) await this.refresh();
      else if (current !== view) this.#set({ view: current });
    } catch (cause) {
      if (!this.#current(generation) || this.#state.view !== view) return;
      const problem = ConnectError.from(cause);

      if (problem.code === Code.Unimplemented) this.activityUnavailable = true;
      else if (lostAccess.includes(problem.code)) {
        this.#lose(problem);
        await this.refresh();
      }
    }
  }

  dispose() {
    this.#generation++;
    this.#lifetime.abort();
  }
}
