import { create } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";

/** Fork ancestors retain chain order; this thread's turns use their gateway ordinal, including empty turns. */
export function orderThreadTurns(turns: readonly ui.Turn[]): ui.Turn[] {
  return turns
    .filter((turn) => turn.inherited)
    .concat(turns.filter((turn) => !turn.inherited).sort((a, b) => a.ordinal - b.ordinal));
}

/** Page reads never advance a live checkpoint or overwrite a newer row already received on the watch. */
export function prependThreadPage(
  current: ui.ThreadSnapshot,
  page: ui.ThreadSnapshot,
  checkpoint = current.cursor,
): ui.ThreadSnapshot {
  if (page.thread?.id !== current.thread?.id) throw new Error("Thread page identity mismatch");

  if (page.historyReset || (page.historyVersion && current.historyVersion !== page.historyVersion))
    throw new Error("Thread history changed");
  const turns = new Set(current.turns.map((turn) => turn.id));
  const items = new Set(current.items.map((entry) => `${entry.fromThreadId}:${entry.item?.itemId}`));
  const supplemental = new Map(current.supplementalTasks.map((entry) => [entry.item?.itemId, entry]));

  const older = page.items
    .filter((entry) => !items.has(`${entry.fromThreadId}:${entry.item?.itemId}`))
    .map((entry) => {
      if (entry.inherited) return entry;
      const task = supplemental.get(entry.item?.itemId);
      supplemental.delete(entry.item?.itemId);

      return task && task.lastSeq > entry.lastSeq ? task : entry;
    });

  const steers = new Set(current.steers.map((steer) => steer.id));
  const sequence = /^range:([^:]+):(\d+)$/.exec(checkpoint);

  return create(ui.ThreadSnapshotSchema, {
    ...current,
    cursor: checkpoint,
    syncCursor:
      sequence && current.syncCursor && current.syncCursor.epoch === sequence[1]
        ? { ...current.syncCursor, appliedSeq: BigInt(sequence[2]!) }
        : current.syncCursor,
    turns: orderThreadTurns([...page.turns.filter((turn) => !turns.has(turn.id)), ...current.turns]),
    items: [...older, ...current.items],
    supplementalTasks: [...supplemental.values()],
    steers: [...page.steers.filter((steer) => !steers.has(steer.id)), ...current.steers],
    historyBeforeTurnId: page.historyBeforeTurnId,
    historyHasMore: page.historyHasMore,
    historyBeforeItemId: page.historyBeforeItemId,
    historyItemsHasMore: page.historyItemsHasMore,
  });
}

/** A history page and the live stream have independent checkpoints. Never advance the stream from a page. */
export function mergeThreadHistoryPage(base: ui.ThreadSnapshot, current: ui.ThreadSnapshot, page: ui.ThreadSnapshot) {
  if (
    base.thread?.id !== current.thread?.id ||
    base.historyVersion !== current.historyVersion ||
    base.historyBeforeTurnId !== current.historyBeforeTurnId ||
    base.historyBeforeItemId !== current.historyBeforeItemId ||
    (base.cursor && !current.cursor)
  )
    return { snapshot: current, resume: false };

  const live = current.syncCursor;
  const read = page.syncCursor;

  if (live && read) {
    if (read.threadId !== live.threadId || read.epoch !== live.epoch) throw new Error("Thread history changed");

    // The page already includes earlier edits through its own seq. Later edits, including deletions outside the
    // old window, must reach the expanded window before we can keep the higher live checkpoint.
    const resume = read.appliedSeq < live.appliedSeq;
    const checkpoint = resume ? `range:${read.epoch}:${read.appliedSeq}` : current.cursor;

    return { snapshot: prependThreadPage(current, page, checkpoint), resume };
  }

  // Older gateways have opaque cursors. Replay changes observed while the page was being read.
  return { snapshot: prependThreadPage(current, page, base.cursor), resume: true };
}

type BotHistory = bots.BotConversation | bots.ReadBotExchangeResponse;

export function prependBotPage<T extends BotHistory>(current: T, page: T, checkpoint = current.cursor): T {
  if (page.historyReset) throw new Error("Bot history changed");
  const ids = new Set(current.messages.map((message) => message.id));

  return {
    ...current,
    cursor: checkpoint,
    messages: [...page.messages.filter((message) => !ids.has(message.id)), ...current.messages].sort((a, b) =>
      a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : a.id.localeCompare(b.id),
    ),
    historyBeforeSeq: page.historyBeforeSeq,
    historyHasMore: page.historyHasMore,
  };
}

/** Ignore edits outside a loaded tail. They are read authoritatively when that older page is requested. */
export function loadedThreadDelta(base: ui.ThreadSnapshot, next: ui.ThreadSnapshot): ui.ThreadSnapshot {
  if (!base.historyHasMore) return next;
  const first = base.turns.find((turn) => turn.id === base.historyBeforeTurnId);

  if (!first || first.inherited) return next;
  const loaded = new Set(base.turns.map((turn) => turn.id));

  const turns = next.turns.filter(
    (turn) => loaded.has(turn.id) || turn.inherited || turn.status === "queued" || turn.ordinal >= first.ordinal,
  );

  const ids = new Set(turns.map((turn) => turn.id));

  return { ...next, turns, items: next.items.filter((entry) => !entry.turnId || ids.has(entry.turnId)) };
}
