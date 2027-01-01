import { isStandaloneMessage, isTurnMessage } from "@canopy/client-state/voice-transcript";
import type { FoldedRow } from "./work-groups.ts";

function message(row: FoldedRow) {
  if (row.kind !== "row" && row.kind !== "answer") return;

  return row.row?.kind === "item" && !row.row.inputOf ? row.row.node.entry : undefined;
}

/**
 * Folding emits the whole turn at its input. Pull speech forward only when a visible message
 * overtook it. Leave trailing speech after the footer and keep the original virtual row keys.
 * Each call covers one source thread, whose standalone rows are already ordered by firstSeq.
 */
export function restoreSpeechOrder(rows: FoldedRow[]): FoldedRow[] {
  const speech: { row: FoldedRow; seq: bigint }[] = [];

  for (const row of rows) {
    const entry = message(row);

    if (entry && isStandaloneMessage(entry)) speech.push({ row, seq: entry.firstSeq });
  }

  if (!speech.length) return rows;
  const ordered: FoldedRow[] = [];
  let at = 0;

  for (const row of rows) {
    const entry = message(row);

    if (entry && isStandaloneMessage(entry)) {
      if (speech[at]?.row === row) {
        ordered.push(row);
        at++;
      }

      continue;
    }

    if (entry && isTurnMessage(entry)) {
      while (at < speech.length && speech[at]!.seq < entry.firstSeq) ordered.push(speech[at++]!.row);
    }

    ordered.push(row);
  }

  return ordered;
}
