import type { ui } from "@canopy/contracts";
import type { ChatRow } from "./layout.ts";

type Occurrence = { file: ui.Attachment; at: Date };

/** Same name and different bytes establish distinct copies, not a version number or a preferred download. */
export function attachmentLabels(
  rows: readonly ChatRow[],
  timeLabel: (at: Date) => string,
  formatLocalDateTime: (at: Date) => string,
) {
  const groups = new Map<string, Occurrence[]>();
  const labels = new Map<ui.Attachment, string>();

  for (const row of rows) {
    if (row.kind !== "message") continue;
    const { at, senderId, messengerLabel, attachments, delivery } = row.message;

    if (!at || !attachments || delivery) continue;

    for (const file of attachments) {
      if (!/^[\da-f]{64}$/i.test(file.sha256) || file.kind === "image" || file.kind === "audio") continue;
      const key = JSON.stringify([senderId, messengerLabel, file.name]);
      const group = groups.get(key);

      if (group) group.push({ file, at });
      else groups.set(key, [{ file, at }]);
    }
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const first = group[0]!;

    if (group.every(({ file }) => file.sha256 === first.file.sha256)) continue;
    const sameDay = group.every(({ at }) => at.toDateString() === first.at.toDateString());
    const byTime = new Map<string, Occurrence[]>();
    const stampFor = sameDay ? timeLabel : formatLocalDateTime;

    for (const occurrence of group) {
      const stamp = stampFor(occurrence.at);
      const copies = byTime.get(stamp);

      if (copies) copies.push(occurrence);
      else byTime.set(stamp, [occurrence]);
    }

    for (const [stamp, copies] of byTime) {
      // Only disambiguate different files that share the same displayed time.
      const hashes = [...new Set(copies.map(({ file }) => file.sha256))];
      let length = 6;

      while (new Set(hashes.map((hash) => hash.slice(0, length))).size < hashes.length) length++;

      for (const { file } of copies)
        labels.set(file, hashes.length > 1 ? `${stamp} · ${file.sha256.slice(0, length)}` : stamp);
    }
  }

  return labels;
}
