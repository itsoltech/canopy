import { ui } from "@canopy/contracts";
import { create } from "@bufbuild/protobuf";
import { applyRoomActivity, hasRoomActivity } from "@canopy/client-state/room-activity";
import { HttpError } from "#lib/shared/http.ts";
import { getRoom, getRoomActivity, onRoomArchived } from "./api.ts";

function combine(newest: ui.BotRoomView, older: ui.BotRoomView[]) {
  const oldest = older.at(-1);

  if (!oldest) return newest;
  const ordered = [...older.toReversed(), newest];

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

/** Follow the visible room while keeping the owner's loaded history across refreshes. */
export class RoomHistory {
  view = $state.raw<ui.BotRoomView>();
  error = $state("");
  loading = $state(false);
  #generation = 0;
  constructor(readonly id: string) {}

  async refresh(older = false, target?: string, head?: ui.BotRoomView) {
    if (this.loading) return;
    this.loading = true;
    const generation = ++this.#generation;

    try {
      const latest = head ?? (await getRoom(this.id));

      if (generation !== this.#generation) return;

      if (this.view && this.view.room?.epoch !== latest.room?.epoch) {
        this.view = latest;
        this.error = "";

        return;
      }

      const cursorBeforeLoad = this.view?.nextBeforeSequence;
      const through = older && cursorBeforeLoad !== undefined ? cursorBeforeLoad - 1n : this.view?.entries[0]?.sequence;
      const pages: ui.BotRoomView[] = [];
      let page = latest;
      let looking = !!target;

      while (page.nextBeforeSequence !== undefined) {
        const cursor = page.nextBeforeSequence;

        if (looking && page.entries.some((entry) => entry.id === target)) looking = false;

        if (!looking && (through === undefined || cursor <= through)) break;
        page = await getRoom(this.id, cursor);

        if (generation !== this.#generation) return;

        if (page.room?.epoch !== latest.room?.epoch) {
          const fresh = await getRoom(this.id);

          if (generation !== this.#generation) return;
          this.view = fresh;
          this.error = "";

          return;
        }

        pages.push(page);

        if (page.nextBeforeSequence !== undefined && page.nextBeforeSequence >= cursor) break;
      }

      this.view = combine(latest, pages);
      this.error = "";
    } catch (cause) {
      if (generation !== this.#generation) return;

      if (cause instanceof HttpError && [401, 403, 404].includes(cause.status)) this.view = undefined;
      else if (head) this.view = head;
      this.error = cause instanceof Error ? cause.message : "Could not load this group. Try again.";
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }

  apply(view: ui.BotRoomView) {
    this.#generation++;
    this.loading = false;
    this.error = "";
    const earliest = this.view?.entries[0]?.sequence;

    if (
      this.view?.room?.epoch === view.room?.epoch &&
      earliest !== undefined &&
      view.nextBeforeSequence !== undefined &&
      earliest < view.nextBeforeSequence
    ) {
      // Install a complete refresh at once so the feed keeps the reader's anchor after a room action.
      void this.refresh(false, undefined, view);
    } else {
      this.view = view;
    }
  }

  async #refreshActivity(view: ui.BotRoomView) {
    const generation = this.#generation;

    try {
      const live = await getRoomActivity(this.id);

      if (generation !== this.#generation || this.view !== view) return;

      const current = applyRoomActivity(view, live);

      if (!current) await this.refresh();
      else if (current !== view) this.view = current;
    } catch (cause) {
      if (generation !== this.#generation || this.view !== view) return;

      if (cause instanceof HttpError && [401, 403, 404].includes(cause.status)) {
        this.view = undefined;
        this.error = cause.message;
        await this.refresh();
      }
    }
  }

  follow(supportsActivity: () => boolean) {
    let nextFullRead = 0;
    let readingActivity = false;

    const refresh = () => {
      if (document.hidden || this.loading) return;
      nextFullRead = Date.now() + 5000;
      void this.refresh();
    };

    const poll = async () => {
      if (document.hidden || this.loading) return;

      if (Date.now() >= nextFullRead) return refresh();
      const view = this.view;

      if (readingActivity || this.error || !view || !supportsActivity() || !hasRoomActivity(view)) return;

      readingActivity = true;

      try {
        await this.#refreshActivity(view);
      } finally {
        readingActivity = false;
      }
    };

    refresh();
    const timer = setInterval(() => void poll(), 1250);

    const stopArchive = onRoomArchived((view) => {
      if (view.room?.id === this.id) this.apply(view);
    });

    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);

    return () => {
      this.#generation++;
      clearInterval(timer);
      stopArchive();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }
}
