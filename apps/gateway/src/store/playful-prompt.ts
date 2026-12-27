import { previewShortcuts, promptGuidance, promptShortcuts } from "@canopy/domain/playful-prompts";
import { mentionsFromJson } from "./mentions.ts";
import type { TurnRow } from "./rows.ts";

type Input = TurnRow["input"];

export const hintPrefix = "\n\n[canopy] ";

/** Only the original composer text can request a hint. Keep authorship and permissions independent. */
export function withPlayfulHint<T extends Input | undefined>(input: T, message: string, enabled: boolean) {
  if (!enabled || input?.shellCommand !== undefined) return input;

  const ranges = mentionsFromJson(input?.mentions).map(({ start, end }) => ({ start, end }));

  for (const { start, end } of input?.quotes ?? []) {
    if (start !== undefined && end !== undefined) ranges.push({ start, end });
  }

  const shortcuts = promptShortcuts(message, ranges);

  if (!shortcuts.length) return input;

  return {
    ...input,
    text: input?.text ?? message,
    playfulHint: promptGuidance(shortcuts),
    playfulShortcuts: previewShortcuts(shortcuts).map(({ start, end, kind }) => ({ start, end, kind })),
  };
}

/** Appending only at dispatch preserves chip offsets and keeps drafts, history and retries clean. */
export function workerPrompt({ text = "", playfulHint }: Input) {
  return playfulHint ? text + hintPrefix + playfulHint : text;
}
