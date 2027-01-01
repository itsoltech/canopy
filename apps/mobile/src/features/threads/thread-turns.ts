import { create } from "@bufbuild/protobuf";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { matchesSpeech, voiceDelegation } from "@canopy/client-state/voice-transcript";
import { ui } from "@canopy/contracts";
import { dayKey } from "@canopy/domain/format";
import { orderThreadTurns } from "@canopy/domain/history-pages";
import { waitingTurn } from "@canopy/domain/queue";
import { isStandaloneMessage, timelineRowKey, type TimelineRow } from "./timeline-entries";

/** Older snapshots lack the withdrawal marker on cancelled, unsent requests to the parent. */
export function turnWithdrawal(turn: ui.Turn) {
  if (turn.withdrawn) return turn.withdrawn;

  return turn.trigger === "interaction" && turn.status === "cancelled" && !turn.startedAt && !turn.dispatched
    ? "consumed"
    : "";
}

const ordered = new WeakMap<ui.Turn[], { known: Set<string>; turns: ui.Turn[] }>();

/** The timeline's turns. Queued messages wait in the tray's queue; a turn shows once the gateway starts it. */
export function visibleTurns(snapshot: ui.ThreadSnapshot | undefined) {
  if (!snapshot) return [];
  let index = ordered.get(snapshot.turns);

  if (!index) {
    const all = orderThreadTurns(snapshot.turns.filter((turn) => !turnWithdrawal(turn)));
    index = { known: new Set(all.map(timelineRowKey)), turns: all.filter((turn) => !waitingTurn(turn)) };
    ordered.set(snapshot.turns, index);
  }

  // Streaming text keeps the same ordered turns unless a provider item needs a placeholder.
  const { known, turns } = index;

  const missing = snapshot.items.some(
    (item) => !isStandaloneMessage(item) && !known.has(`${item.fromThreadId}:${item.turnId}`),
  );

  return missing ? withPlaceholders(snapshot, new Set(known), [...turns]) : turns;
}

function withPlaceholders(snapshot: ui.ThreadSnapshot, known: Set<string>, turns: ui.Turn[]) {
  const sequences = new Map<string, bigint>();

  for (const entry of snapshot.items) {
    if (isStandaloneMessage(entry)) continue;
    const key = `${entry.fromThreadId}:${entry.turnId}`;
    const previous = sequences.get(key);

    if (previous === undefined || entry.firstSeq < previous) sequences.set(key, entry.firstSeq);
  }

  // Provider-origin events can arrive before a turn update. Keep those entries visible.
  for (const item of snapshot.items) {
    if (isStandaloneMessage(item)) continue;
    const key = `${item.fromThreadId}:${item.turnId}`;

    if (!known.has(key)) {
      known.add(key);

      const placeholder = create(ui.TurnSchema, {
        id: item.turnId,
        fromThreadId: item.fromThreadId,
        inherited: item.inherited,
        trigger: "provider",
      });

      // Persistent background items may precede the loaded page. Keep them before newer own turns.
      const before = turns.findIndex(
        (turn) =>
          !turn.inherited &&
          !item.inherited &&
          (sequences.get(`${turn.fromThreadId}:${turn.id}`) ?? snapshot.lastSeq) > item.firstSeq,
      );

      turns.splice(before < 0 ? turns.length : before, 0, placeholder);
    }
  }

  return turns;
}

/** Show a new day before the first turn's prompt, including a separately recorded voice prompt. */
export function newDays(
  rows: readonly TimelineRow[],
  entries: ReadonlyMap<string, readonly ui.TimelineItem[]>,
): ReadonlyMap<TimelineRow, Timestamp> {
  const days = new Map<TimelineRow, Timestamp>();
  let last = "";

  for (const [index, turn] of rows.entries()) {
    if ("item" in turn) continue;
    const at = turn.startedAt ?? turn.queuedAt;

    if (!at) continue;
    const day = dayKey(at);

    if (day === last) continue;
    last = day;
    const previous = rows[index - 1];
    const request = voiceDelegation(turn, entries.get(timelineRowKey(turn))?.[0]?.item);

    const spoken =
      request &&
      previous &&
      "item" in previous &&
      previous.fromThreadId === turn.fromThreadId &&
      matchesSpeech(request, previous.item);

    days.set(spoken ? previous : turn, at);
  }

  return days;
}
