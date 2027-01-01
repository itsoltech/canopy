import { AgentTool, type ui } from "@canopy/contracts";

// A short call and its reset can arrive in the same frame. Keep the label legible between calls.
const HIDE_DELAY_MS = 1200;

interface TurnUse {
  calls: Set<string>;
  hide?: ReturnType<typeof setTimeout>;
}

/** Watch-local only. A start can precede its sequence batch, but only a running turn can show the label. */
export class LockedDesktopActivity {
  readonly #turns = new Map<string, TurnUse>();
  #visible = "";

  constructor(readonly changed: (turnId: string) => void) {}

  clear(): void {
    for (const use of this.#turns.values()) clearTimeout(use.hide);
    this.#turns.clear();
    this.#show("");
  }

  apply(snapshot: ui.ThreadSnapshot, update: ui.ThreadUpdate, previous?: ui.ThreadSnapshot): void {
    const { change } = update;
    const thread = snapshot.thread;

    if (
      !thread ||
      update.syncStatus?.reason ||
      thread.archivedAt ||
      thread.deletedAt ||
      thread.worktree?.removedAt ||
      thread.status === "archived" ||
      thread.status === "failed" ||
      (previous?.thread && (previous.thread.id !== thread.id || previous.thread.workerId !== thread.workerId)) ||
      (previous?.syncCursor && previous.syncCursor.epoch !== snapshot.syncCursor?.epoch)
    ) {
      this.clear();

      return;
    }

    if (change.case === "lockedDesktopActivity") {
      const { id, turnId, workerId, tool } = change.value;

      if (!id || !turnId || !workerId || workerId !== thread.workerId || tool !== AgentTool.DESKTOP) return;
      const use: TurnUse = this.#turns.get(turnId) ?? { calls: new Set() };
      clearTimeout(use.hide);
      use.calls.add(id);
      this.#turns.set(turnId, use);
    } else if (change.case === "automationActivityReset") {
      if (!change.value) this.clear();
      else this.#finish(change.value);

      return;
    } else if (snapshot.turns === previous?.turns) return;

    let visible = "";

    for (const [id, use] of this.#turns) {
      const turn = snapshot.turns.find((row) => row.id === id && !row.inherited);

      if (turn?.status === "running" && !turn.rewindId && !turn.withdrawn) visible = id;
      else if (id === this.#visible || (turn && turn.status !== "queued")) {
        clearTimeout(use.hide);
        this.#turns.delete(id);
      }
    }

    this.#show(visible);
  }

  #finish(callId: string): void {
    for (const [id, use] of this.#turns) {
      if (!use.calls.delete(callId) || use.calls.size) continue;
      use.hide = setTimeout(() => {
        this.#turns.delete(id);

        if (this.#visible === id) this.#show("");
      }, HIDE_DELAY_MS);
    }
  }

  #show(turnId: string): void {
    if (this.#visible === turnId) return;
    this.#visible = turnId;
    this.changed(turnId);
  }
}
