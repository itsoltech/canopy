import { previewShortcuts, promptGuidance, promptShortcuts } from "@canopy/domain/playful-prompts";
import { mentionsFromJson } from "./mentions.ts";
import type { ui } from "@canopy/contracts";
import type { TurnRow } from "./rows.ts";

type Input = TurnRow["input"];

export const hintPrefix = "\n\n[canopy] ";

/** Both direct checkout and prepared worktree creation use the same submission metadata. */
export function initialPrompt(request: ui.CreateThreadRequest, input: Input) {
  return withPlayfulHint(
    request.viaMcp ? { ...input, viaMcp: true } : input,
    request.initialMessage,
    request.playfulMode,
  );
}

/** Match only the submitted text, before platform notes. Keep authorship and permissions independent. */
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
    playfulShortcuts: previewShortcuts(shortcuts),
  };
}

/** Appending only at dispatch preserves chip offsets and keeps drafts, history and retries clean. */
export function workerPrompt({ text = "", playfulHint }: Input) {
  return playfulHint ? text + hintPrefix + playfulHint : text;
}
