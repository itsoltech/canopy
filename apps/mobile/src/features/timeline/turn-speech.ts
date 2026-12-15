import { isStandaloneMessage, isTurnMessage } from "@canopy/client-state/voice-transcript";
import type { ui } from "@canopy/contracts";
import type { StandaloneMessage } from "../threads/timeline-entries";
import type { BodyRow } from "./turn-plan";

export type SpeechBefore = ReadonlyMap<string, readonly StandaloneMessage[]>;

/** Keep speech out of answer selection, copy, steers and fold counts. Its anchor may be hidden work. */
export function turnSpeech(items: readonly ui.TimelineItem[]) {
  const before = new Map<string, StandaloneMessage[]>();

  if (!items.some(isStandaloneMessage)) return { entries: items, before };
  let pending: StandaloneMessage[] = [];

  const entries = items.filter((entry) => {
    if (isStandaloneMessage(entry)) {
      pending.push(entry);

      return false;
    }

    if (pending.length && entry.item && isTurnMessage(entry)) {
      before.set(`item:${entry.item.itemId}`, pending);
      pending = [];
    }

    return true;
  });

  return { entries, before };
}

/** Split the collapsible rail at spoken messages, keeping a single header and disclosure choice. */
export function workParts(work: readonly BodyRow[], before: SpeechBefore) {
  const parts: (readonly BodyRow[] | StandaloneMessage)[] = [];
  let start = 0;

  if (before.size) {
    for (const [index, row] of work.entries()) {
      const speech = before.get(row.key);

      if (!speech) continue;

      if (index > start) parts.push(work.slice(start, index));
      parts.push(...speech);
      start = index;
    }
  }

  if (start < work.length) parts.push(start ? work.slice(start) : work);

  return parts;
}
