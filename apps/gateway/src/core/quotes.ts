import { NotFound } from "../store/errors.ts";
import { joinNotes, composeQuotes, withAttachmentsNote } from "@canopy/domain";
import type { StoredQuote } from "../store/quotes.ts";
import type { TurnRow } from "../store/store.ts";
import type { GatewayCore } from "./core.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreBackgroundFailure, coreRun } from "./core-broadcast.ts";

export async function coreCheckQuoteSources(core: GatewayCore, quotes: StoredQuote[], thread: string): Promise<void> {
  for (const quote of quotes) {
    if (quote.pullRequest) {
      Object.assign(quote, await core.github.resolveCitation(thread, quote));
      continue;
    }

    if (!quote.sourceThreadId) continue;

    // An unverifiable source cannot supply a quoted message.
    const source = await coreRun(core, (s) => s.thread(quote.sourceThreadId!)).catch((cause: unknown) => {
      if (!(cause instanceof NotFound)) coreBackgroundFailure(core, "Could not verify the quoted thread")(cause);
    });

    if (!source || source.owner_user_id !== core[coreState].options.userId)
      throw new InvalidError("citation source not found");
  }
}

/**
 * The input with the message's quotes: their note follows any other note (attachments), the user's text comes
 * last. Without quotes the input is unchanged.
 */
export function withQuotes<I extends TurnRow["input"]>(
  input: I,
  quotes: readonly StoredQuote[],
): I | (I & { text: string }) {
  if (quotes.length === 0) return input;
  const message = input.message ?? input.text ?? "";
  const composed = composeQuotes(message, [], quotes);
  const note = joinNotes(input.note ?? "", composed.note);

  return {
    ...input,
    text: note ? withAttachmentsNote(note, composed.message) : composed.message,
    note,
    message,
    quotes: [...quotes],
  };
}
