import type { Item, ui } from "@canopy/contracts";
import { turnNotices, type NoticeState } from "@canopy/domain/turn-notices";

export const EMPTY_NOTICES: readonly (ui.ThreadNotice & NoticeState)[] = [];
export const EMPTY_STEERS: readonly ui.Steer[] = [];
const EMPTY_TASKS: ReadonlyMap<string, Item> = new Map();

function sameNoticeList(
  a: readonly (ui.ThreadNotice & NoticeState)[] | undefined,
  b: readonly (ui.ThreadNotice & NoticeState)[],
): boolean {
  if (!a || a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) {
    // SAFETY: Both dense notice lists have the same length and i is within that length.
    const left = a[i]!;
    const right = b[i]!;

    if (
      left !== right &&
      (left.seq !== right.seq ||
        left.notice !== right.notice ||
        left.turnId !== right.turnId ||
        left.count !== right.count ||
        left.recovered !== right.recovered)
    )
      return false;
  }

  return true;
}

function sameSteers(a: readonly ui.Steer[], b: readonly ui.Steer[]): boolean {
  if (a === b) return true;

  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;

  return true;
}

/**
 * Ref-backed lookup and per-turn stability cache for ThreadTimeline.
 * Unchanged turns keep identical directory/notices/steers/tasks references while the active turn streams.
 */
export class TimelineLookup {
  snapshot: ui.ThreadSnapshot | undefined;
  turns: readonly ui.Turn[] = [];
  thread: ui.Thread | undefined;

  #items = new Map<string, Item>();
  #entriesByItemId = new Map<string, ui.TimelineItem>();
  #turnsById = new Map<string, ui.Turn>();
  #deliveries = new Map<string, ui.BusDelivery>();
  #queuedSteers = new Map<string, ui.Steer>();
  #tasks: ReadonlyMap<string, Item> = EMPTY_TASKS;
  #steers: readonly ui.Steer[] = EMPTY_STEERS;
  #noticesByTurn = new Map<string, readonly (ui.ThreadNotice & NoticeState)[]>();
  #looseNotices: readonly (ui.ThreadNotice & NoticeState)[] = EMPTY_NOTICES;

  sync(snapshot: ui.ThreadSnapshot | undefined, turns: readonly ui.Turn[], thread: ui.Thread | undefined) {
    const previous = this.snapshot;
    const turnsChanged = this.turns !== turns;
    this.snapshot = snapshot;
    this.turns = turns;
    this.thread = thread;

    const itemsChanged = previous?.items !== snapshot?.items;

    if (itemsChanged) this.#indexItems(snapshot?.items ?? []);

    if (turnsChanged) this.#turnsById = new Map(turns.map((turn) => [turn.id, turn]));

    if (previous?.busDeliveries !== snapshot?.busDeliveries)
      this.#deliveries = new Map((snapshot?.busDeliveries ?? []).map((delivery) => [delivery.callId, delivery]));

    if (previous?.steers !== snapshot?.steers) this.#indexSteers(snapshot?.steers ?? EMPTY_STEERS);

    if (itemsChanged || turnsChanged || previous?.notices !== snapshot?.notices) this.#indexNotices();
  }

  #indexItems(items: readonly ui.TimelineItem[]) {
    this.#items = new Map();
    this.#entriesByItemId = new Map();
    const nextTasks = new Map<string, Item>();

    for (const entry of items) {
      const item = entry.item;

      if (!item) continue;
      this.#items.set(item.itemId, item);
      this.#entriesByItemId.set(item.itemId, entry);

      if (item.content.case === "backgroundTask" && item.content.value.sourceItemId) {
        nextTasks.set(item.content.value.sourceItemId, item);
      }
    }

    if (nextTasks.size === 0) this.#tasks = EMPTY_TASKS;
    else if (
      nextTasks.size !== this.#tasks.size ||
      [...nextTasks].some(([key, value]) => this.#tasks.get(key) !== value)
    ) {
      this.#tasks = nextTasks;
    }
  }

  #indexSteers(rawSteers: readonly ui.Steer[]) {
    this.#queuedSteers = new Map();

    for (const steer of rawSteers) {
      if (steer.status === "queued" && steer.queuedTurnId && !this.#queuedSteers.has(steer.queuedTurnId)) {
        this.#queuedSteers.set(steer.queuedTurnId, steer);
      }
    }

    if (rawSteers.length === 0) this.#steers = EMPTY_STEERS;
    else if (!sameSteers(this.#steers, rawSteers)) this.#steers = rawSteers;
  }

  #indexNotices() {
    const snapshot = this.snapshot;

    if (!snapshot?.notices.length) {
      this.#noticesByTurn.clear();
      this.#looseNotices = EMPTY_NOTICES;

      return;
    }

    const allNotices = turnNotices(snapshot.notices, this.turns, snapshot.items);
    const grouped = new Map<string, (ui.ThreadNotice & NoticeState)[]>();
    const loose: (ui.ThreadNotice & NoticeState)[] = [];

    for (const notice of allNotices) {
      if (notice.turnId) {
        const list = grouped.get(notice.turnId);

        if (list) list.push(notice);
        else grouped.set(notice.turnId, [notice]);
      } else if (notice.notice?.code !== "thread_rewound") {
        loose.push(notice);
      }
    }

    const nextByTurn = new Map<string, readonly (ui.ThreadNotice & NoticeState)[]>();

    for (const [turnId, list] of grouped) {
      const previous = this.#noticesByTurn.get(turnId);
      nextByTurn.set(turnId, sameNoticeList(previous, list) && previous ? previous : list);
    }

    this.#noticesByTurn = nextByTurn;

    if (loose.length === 0) this.#looseNotices = EMPTY_NOTICES;
    else if (!sameNoticeList(this.#looseNotices, loose)) this.#looseNotices = loose;
  }

  get tasks(): ReadonlyMap<string, Item> {
    return this.#tasks;
  }

  get steers(): readonly ui.Steer[] {
    return this.#steers;
  }

  get looseNotices(): readonly (ui.ThreadNotice & NoticeState)[] {
    return this.#looseNotices;
  }

  noticesFor(turnId: string): readonly (ui.ThreadNotice & NoticeState)[] {
    return this.#noticesByTurn.get(turnId) ?? EMPTY_NOTICES;
  }

  item(id: string): Item | undefined {
    return this.#items.get(id);
  }

  historyBoundary() {
    const snapshot = this.snapshot;

    return snapshot?.historyItemsHasMore ? this.#entriesByItemId.get(snapshot.historyBeforeItemId) : undefined;
  }

  content(id: string) {
    return this.#entriesByItemId.get(id)?.contentRef;
  }

  delivery(callId: string) {
    return this.#deliveries.get(callId);
  }

  queuedFallback(turnId: string) {
    return this.#queuedSteers.get(turnId);
  }

  quoteTime(id: string): string | undefined {
    const entry = this.#entriesByItemId.get(id);
    const turn = entry ? this.#turnsById.get(entry.turnId) : undefined;
    const at = entry?.completedAt ?? turn?.completedAt ?? turn?.startedAt;

    return at ? new Date(Number(at.seconds) * 1000).toLocaleString() : undefined;
  }
}
