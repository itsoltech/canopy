import type { Item, ui } from "@canopy/contracts";
import {
  isStandaloneMessage,
  isTurnMessage,
  matchesSpeech,
  voiceDelegation,
} from "@canopy/client-state/voice-transcript";

export type StandaloneMessage = ui.TimelineItem & { item: Item };

export type TimelineRow = ui.Turn | StandaloneMessage;

export { isStandaloneMessage };

export const timelineRowKey = (row: TimelineRow) =>
  `${row.fromThreadId}:${"item" in row ? `item:${row.item.itemId}` : row.id}`;

/** Turn headers can arrive pages before their replies, including goal continuations without a prompt.
 * Keep them in the snapshot for search, but don't let empty rows push the paging trigger offscreen. */
export function loadedTimelineRows(
  rows: readonly TimelineRow[],
  entries: ReadonlyMap<string, readonly ui.TimelineItem[]>,
  first: ui.TimelineItem | undefined,
) {
  if (!first?.turnId) return rows;

  const boundary = rows.findIndex(
    (row) => !("item" in row) && row.id === first.turnId && row.fromThreadId === first.fromThreadId,
  );

  if (boundary <= 0) return rows;

  return rows.filter(
    (row, index) =>
      index >= boundary ||
      "item" in row ||
      row.status !== "completed" ||
      row.shellCommand !== undefined ||
      row.rewindId ||
      !(row.goalId || row.inputText || row.messageText || row.attachments.length || row.quotes.length) ||
      entries.has(timelineRowKey(row)),
  );
}

/** Keep turn order, interleaving standalone speech by the sequence of its own source thread. */
export function timelineRows(turns: readonly ui.Turn[], items: readonly ui.TimelineItem[]) {
  const parents = new Map<string, string>();

  if (!items.some(isStandaloneMessage)) return { rows: turns, parents };
  const lastMessage = new Map<string, bigint>();
  const bySource = new Map<string, ui.Turn[]>();
  const byId = new Map(turns.map((turn) => [timelineRowKey(turn), turn]));
  const messages = new Map<string, StandaloneMessage[]>();
  const positions = new Map<string, bigint>();

  for (const turn of turns) {
    const group = bySource.get(turn.fromThreadId);

    if (group) group.push(turn);
    else bySource.set(turn.fromThreadId, [turn]);
  }

  for (const [index, entry] of items.entries()) {
    const { fromThreadId, turnId, firstSeq } = entry;

    if (isStandaloneMessage(entry)) {
      const group = messages.get(fromThreadId);

      if (group) group.push(entry);
      else messages.set(fromThreadId, [entry]);
      continue;
    }

    const key = `${fromThreadId}:${turnId}`;

    if (isTurnMessage(entry)) lastMessage.set(key, firstSeq);

    if (positions.has(key)) continue;
    const request = voiceDelegation(byId.get(key), entry.item);
    const next = items[index + 1];

    // The delegation can precede its transcript. Keep the spoken row before the work without changing its ID.
    if (
      request &&
      next?.fromThreadId === fromThreadId &&
      isStandaloneMessage(next) &&
      matchesSpeech(request, next.item)
    )
      positions.set(key, next.firstSeq);
    else positions.set(key, firstSeq);
  }

  const rows: TimelineRow[] = [];
  const sources = new Set([...bySource.keys(), ...messages.keys()]);
  // The current thread follows inherited history, including an ancestor that only has messages.
  sources.delete("");
  sources.add("");

  for (const source of sources) {
    const speech = messages.get(source) ?? [];
    const group = bySource.get(source) ?? [];
    let messageIndex = 0;
    let turnIndex = 0;

    for (const [index, turn] of group.entries()) {
      const position = positions.get(timelineRowKey(turn));

      // An empty turn belongs just before the next turn with items, or at the end until its first event.
      if (position === undefined) continue;

      while (messageIndex < speech.length && speech[messageIndex]!.firstSeq <= position)
        rows.push(speech[messageIndex++]!);

      while (turnIndex <= index) rows.push(group[turnIndex++]!);
    }

    rows.push(...speech.slice(messageIndex), ...group.slice(turnIndex));
  }

  // A turn occupies one virtual cell. Only speech overtaken by a later message
  // needs to render inside that cell. Keep a trailing conversation independently virtualized.
  let previous: ui.Turn | undefined;

  const visible = rows.filter((row) => {
    if (!("item" in row)) {
      previous = row;

      return true;
    }

    if (!previous || previous.rewindId || previous.fromThreadId !== row.fromThreadId) return true;
    const key = timelineRowKey(previous);
    const end = lastMessage.get(key);

    if (end === undefined || row.firstSeq >= end) return true;
    parents.set(timelineRowKey(row), key);

    return false;
  });

  return { rows: visible, parents };
}

/** The loaded window only; unchanged turns retain their entries when another turn streams. */
export class TimelineEntries {
  #groups = new Map<string, readonly ui.TimelineItem[]>();

  build(items: readonly ui.TimelineItem[], parents: ReadonlyMap<string, string>) {
    const groups = new Map<string, ui.TimelineItem[]>();

    for (const item of items) {
      const key = isStandaloneMessage(item) ? parents.get(timelineRowKey(item)) : `${item.fromThreadId}:${item.turnId}`;

      if (!key) continue;
      const group = groups.get(key);

      if (group) group.push(item);
      else groups.set(key, [item]);
    }

    const next = new Map<string, readonly ui.TimelineItem[]>();

    for (const [key, group] of groups) {
      const previous = this.#groups.get(key);
      next.set(
        key,
        previous?.length === group.length && group.every((item, i) => item === previous[i]) ? previous : group,
      );
    }

    this.#groups = next;

    return next;
  }
}
