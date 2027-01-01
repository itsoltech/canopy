import type { TurnInputJson } from "./core-context.ts";

/** Keep an explicit send distinct from authorship for suggestions, commands and attachment-only messages. */
export function ownerMessageInput(input: TurnInputJson | undefined, text: string, suggested = false) {
  const submitted = { ...input, text: input?.text ?? text };

  return suggested || input?.shellCommand !== undefined || !text.trim()
    ? { ...submitted, ownerSubmitted: true }
    : { ...submitted, message: text, humanAuthored: true };
}
