import type { Item, ui } from "@canopy/contracts";
import { matchesSpeech, voiceDelegation } from "@canopy/client-state/voice-transcript";

export type StandaloneMessage = ui.TimelineItem & { item: Item };

export type TimelineRow = ui.Turn | StandaloneMessage;

export function isStandaloneMessage(entry: ui.TimelineItem): entry is StandaloneMessage {
  const { item } = entry;

  if (entry.turnId || !item || item.parentItemId) return false;
  const { content } = item;

  return content.case === "agentMessage" || (content.case === "userMessage" && !content.value.clientId);
}

export const timelineRowKey = (row: TimelineRow) =>
  `${row.fromThreadId}:${"item" in row ? `item:${row.item.itemId}` : row.id}`;

/** Keep turn order, interleaving standalone speech by the sequence of its own source thread. */
export function timelineRows(turns: readonly ui.Turn[], items: readonly ui.TimelineItem[]): readonly TimelineRow[] {
  if (!items.some(isStandaloneMessage)) return turns;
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

  return rows;
}

/** The loaded window only; unchanged turns retain their entries when another turn streams. */
export class TimelineEntries {
  #groups = new Map<string, readonly ui.TimelineItem[]>();

  build(items: readonly ui.TimelineItem[]) {
    const groups = new Map<string, ui.TimelineItem[]>();

    for (const item of items) {
      if (isStandaloneMessage(item)) continue;
      const key = `${item.fromThreadId}:${item.turnId}`;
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
