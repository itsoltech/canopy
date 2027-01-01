import { equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { sameItems } from "@canopy/domain/same-items";
import { needsYou } from "@canopy/domain/thread-activity";

const LIST_REFRESH_MS = 200;

// Publish both sides of a prompt so a second request can alert even within one window.
function immediate(previous: ui.Thread | undefined, thread: ui.Thread) {
  if (!previous) return true;

  return (
    !!thread.deletedAt ||
    (previous.status === "archived") !== (thread.status === "archived") ||
    previous.snoozed !== thread.snoozed ||
    previous.markedUnread !== thread.markedUnread ||
    previous.unseenResult !== thread.unseenResult ||
    previous.noticeResultSeq !== thread.noticeResultSeq ||
    // Older gateways use the preceding busy status to distinguish consecutive results.
    (!!thread.unseenResult && previous.status !== thread.status) ||
    needsYou(previous) !== needsYou(thread) ||
    previous.hasPendingRequests !== thread.hasPendingRequests ||
    previous.pendingInteractions !== thread.pendingInteractions ||
    previous.noticeInteractionCount !== thread.noticeInteractionCount ||
    previous.noticeInteractionId !== thread.noticeInteractionId
  );
}

/** Lists use the sequence only to enable title regeneration after the first event.
 * The conversation reads its own usage and detailed status from WatchThread. */
export function sameListRow(previous: ui.Thread, thread: ui.Thread) {
  return (
    (previous.lastSeq === 0n) === (thread.lastSeq === 0n) &&
    equals(ui.ThreadSchema, previous, {
      ...thread,
      lastSeq: previous.lastSeq,
      contextUsage: previous.contextUsage,
      statusDetail: previous.statusDetail,
    })
  );
}

/** React reads a consistent published version. Actions and snapshot merges include pending stream rows. */
export class OverviewThreads {
  private byId = new Map<string, ui.Thread>();
  private pending = new Map<string, ui.Thread>();
  private rows: ui.Thread[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  snapshot = () => this.rows;
  thread = (id: string | undefined) => (id ? this.byId.get(id) : undefined);

  latestThread(id: string) {
    return this.pending.get(id) ?? this.byId.get(id);
  }

  latest() {
    if (!this.pending.size) return [...this.byId.values()];

    return [...new Map([...this.byId, ...this.pending]).values()];
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  update = (apply: (rows: ui.Thread[]) => ui.Thread[]) => {
    const current = this.latest();
    const rows = apply(current);

    if (sameItems(current, rows)) {
      if (this.pending.size) this.flush();

      return;
    }

    this.stop();
    this.byId = new Map(rows.map((thread) => [thread.id, thread]));
    this.rows = rows;
    this.notify();
  };

  upsert = (thread: ui.Thread) => {
    this.pending.set(thread.id, thread);
    this.flush();
  };

  receive(thread: ui.Thread) {
    const previous = this.latestThread(thread.id);

    // Linked snapshots are followed by legacy upserts for the exact same rows.
    if (previous && previous.lastSeq === thread.lastSeq && equals(ui.ThreadSchema, previous, thread)) return;
    this.pending.set(thread.id, thread);

    if (immediate(previous, thread)) this.flush();
    // A fixed window also publishes during sustained traffic.
    else this.timer ??= setTimeout(() => this.flush(), LIST_REFRESH_MS);
  }

  stop = () => {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.clear();
  };

  private flush() {
    let listChanged = false;

    for (const [id, thread] of this.pending) {
      const previous = this.byId.get(id);
      listChanged ||= !previous || !sameListRow(previous, thread);
      this.byId.set(id, thread);
    }

    this.stop();

    if (listChanged) this.rows = [...this.byId.values()];
    this.notify();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}
