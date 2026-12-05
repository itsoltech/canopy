import type { ParticipantView } from "@canopy/domain/bot-chat";
import { MentionKind, type Mention } from "@canopy/contracts";

/** Explicit mention ids and ranges, including bots renamed or removed since sending. */
export function structuredMentionRanges(
  text: string,
  mentions: readonly Mention[],
  bots: readonly ParticipantView[],
): { start: number; end: number; bot: ParticipantView }[] {
  return mentions
    .filter((m) => m.kind === MentionKind.BOT && m.start < m.end && m.end <= text.length)
    .sort((a, b) => a.start - b.start)
    .map((m) => ({
      start: m.start,
      end: m.end,
      bot: bots.find((b) => b.id === m.name) ?? {
        id: m.name,
        kind: "bot",
        name: m.label || text.slice(m.start + 1, m.end),
      },
    }));
}
