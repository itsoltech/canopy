import { ui } from "@canopy/contracts";
import { create } from "@bufbuild/protobuf";
import { HttpError } from "#lib/shared/http.ts";
import { getRoom } from "./api.ts";

function combine(first: ui.BotRoomView, older: ui.BotRoomView) {
  function merge<T extends { id: string }>(earlier: T[], newer: T[]) {
    return [...new Map([...earlier, ...newer].map((item) => [item.id, item])).values()];
  }

  return create(ui.BotRoomViewSchema, {
    room: first.room,
    entries: merge(older.entries, first.entries),
    assignments: merge(older.assignments, first.assignments),
    discussions: merge(older.discussions, first.discussions),
    findings: merge(older.findings, first.findings),
    nextBeforeSequence: older.nextBeforeSequence,
  });
}

/** Follow the visible room while keeping the owner's loaded history across refreshes. */
export class RoomHistory {
  view = $state.raw<ui.BotRoomView>();
  error = $state("");
  loading = $state(false);
  #generation = 0;
  #earliest?: bigint;
  constructor(readonly id: string) {}

  async refresh(older = false) {
    if (this.loading) return;
    this.loading = true;
    const generation = ++this.#generation;

    try {
      let view = await getRoom(this.id);

      if (generation !== this.#generation) return;
      const cursorBeforeLoad = this.view?.nextBeforeSequence;
      const through = older && cursorBeforeLoad !== undefined ? cursorBeforeLoad - 1n : this.#earliest;

      while (through !== undefined && view.nextBeforeSequence !== undefined && view.nextBeforeSequence > through) {
        const cursor = view.nextBeforeSequence;
        const batch = await getRoom(this.id, cursor);

        if (generation !== this.#generation) return;

        if (batch.room?.epoch !== view.room?.epoch) {
          this.#earliest = undefined;
          view = await getRoom(this.id);
          break;
        }

        view = combine(view, batch);

        if (view.nextBeforeSequence !== undefined && view.nextBeforeSequence >= cursor) break;
      }

      if (generation !== this.#generation) return;

      if (older) this.#earliest = view.entries[0]?.sequence;
      this.view = view;
      this.error = "";
    } catch (cause) {
      if (generation !== this.#generation) return;

      if (cause instanceof HttpError && [401, 403, 404].includes(cause.status)) this.view = undefined;
      this.error = cause instanceof Error ? cause.message : "Could not load this room. Try again.";
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }

  apply(view: ui.BotRoomView) {
    this.#generation++;
    this.loading = false;
    this.error = "";
    this.view = view;

    if (this.#earliest !== undefined) void this.refresh();
  }

  follow() {
    const refresh = () => {
      if (!document.hidden) void this.refresh();
    };

    refresh();
    const timer = setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);

    return () => {
      this.#generation++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }
}
