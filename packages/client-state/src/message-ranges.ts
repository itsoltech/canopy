import type { Mention, ui } from "@canopy/contracts";
import { hasSentinel } from "@canopy/domain/markdown";
import { previewShortcuts, promptShortcuts, type PromptShortcut } from "@canopy/domain/playful-prompts";
import { shortcutEffects } from "./playful.ts";

export type MessageShortcut = Pick<ui.PlayfulShortcut, "start" | "end" | "kind" | "hint">;

export const isPlacedQuote = (q: ui.Quote): q is ui.Quote & { start: number; end: number } =>
  q.start !== undefined && q.end !== undefined;

interface InlineContent {
  readonly mentions: readonly Mention[];
  readonly quotes?: readonly ui.Quote[] | undefined;
}

/** UTF-16 ranges shared by the composer and sent-message Markdown. */
export function rangesOf({ mentions, quotes = [] }: InlineContent) {
  return [
    ...mentions.map((mention) => ({ start: mention.start, end: mention.end, mention, quote: undefined })),
    ...quotes.filter(isPlacedQuote).map((quote) => ({ start: quote.start, end: quote.end, quote, mention: undefined })),
  ].sort((a, b) => a.start - b.start);
}

/** Preview unsent text. Suggested replies have no inline mentions or quotes. */
export function pendingShortcuts(text: string, content: InlineContent = { mentions: [] }) {
  return previewShortcuts(promptShortcuts(text, rangesOf(content)));
}

/** Sent messages use their original offsets. Ignore shortcut kinds from a newer gateway. */
export function messageRanges(text: string, content: InlineContent, shortcuts?: readonly MessageShortcut[]) {
  const ranges = rangesOf(content);

  if (!shortcuts?.length || hasSentinel(text)) return ranges;

  const known = shortcuts.filter(
    (range): range is PromptShortcut =>
      Object.hasOwn(shortcutEffects, range.kind) && range.start < range.end && range.end <= text.length,
  );

  return [...ranges, ...known];
}
