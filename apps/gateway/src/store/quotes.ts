import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { QUOTE_LIMITS, isQuoteSourceKind, type PullRequestCitation } from "@canopy/domain";
import type { Mention } from "@canopy/contracts";

/** A quote of a message (SendMessage.quotes) as kept in the turn's or steer's input JSON. */
export interface StoredQuote {
  text: string;
  comment?: string;
  sourceItemId?: string;
  sourceThreadId?: string;
  sourceKind?: string;
  language?: string;
  start?: number;
  end?: number;
  sourceAuthor?: string;
  sourceTime?: string;
  pullRequest?: PullRequestCitation;
}

export function toUiQuote(quote: StoredQuote): ui.Quote {
  return create(ui.QuoteSchema, {
    text: quote.text,
    comment: quote.comment ?? "",
    sourceItemId: quote.sourceItemId ?? "",
    sourceThreadId: quote.sourceThreadId ?? "",
    sourceKind: quote.sourceKind ?? "",
    language: quote.language ?? "",
    start: quote.start,
    end: quote.end,
    sourceAuthor: quote.sourceAuthor ?? "",
    sourceTime: quote.sourceTime ?? "",
    pullRequest: quote.pullRequest,
  });
}

const MAX_ID = 200;

/**
 * The quotes of a message, checked (docs/ui-api.md, "Cytaty"): within the limits, non-empty text, a known source
 * kind. The source ids are kept as given: they only point the UI back to the quoted item.
 */
export function checkedQuotes(
  quotes: readonly ui.Quote[],
  invalid: (message: string) => Error,
  text?: string,
  mentions: readonly Mention[] = [],
): StoredQuote[] {
  if (quotes.length > QUOTE_LIMITS.maxQuotes)
    throw invalid(`up to ${QUOTE_LIMITS.maxQuotes} quotes can go with one message`);

  let end = 0;

  return [...quotes]
    .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity))
    .map((quote, index) => {
      const label = `quote ${index + 1}`;

      if (!quote.text.trim()) throw invalid(`${label} is empty`);

      if (quote.text.length > QUOTE_LIMITS.maxTextChars)
        throw invalid(`${label} is longer than ${QUOTE_LIMITS.maxTextChars} characters`);

      if (quote.comment.length > QUOTE_LIMITS.maxCommentChars)
        throw invalid(`the comment on ${label} is longer than ${QUOTE_LIMITS.maxCommentChars} characters`);

      if (quote.sourceKind && !isQuoteSourceKind(quote.sourceKind))
        throw invalid(`${label} has an unknown source kind "${quote.sourceKind}"`);

      if (
        (quote.sourceKind === "pull_request" && !quote.pullRequest) ||
        (quote.pullRequest && !["pull_request", "text_selection"].includes(quote.sourceKind))
      )
        throw invalid(`${label} has an invalid pull request source`);

      if (quote.sourceItemId.length > MAX_ID || quote.sourceThreadId.length > MAX_ID || quote.language.length > 40)
        throw invalid(`${label} has an invalid source`);

      if ((quote.start === undefined) !== (quote.end === undefined)) throw invalid(`${label} has an incomplete range`);

      if (quote.start !== undefined && quote.end !== undefined) {
        if (quote.start < end || quote.end <= quote.start || (text !== undefined && quote.end > text.length))
          throw invalid(`${label} has an invalid range`);
        end = quote.end;

        if (mentions.some((m) => m.start < quote.end! && m.end > quote.start!))
          throw invalid("a citation overlaps a mention");
      }

      return {
        text: quote.text,
        ...(quote.comment.trim() && { comment: quote.comment.trim() }),
        ...(quote.sourceItemId && { sourceItemId: quote.sourceItemId }),
        ...(quote.sourceThreadId && { sourceThreadId: quote.sourceThreadId }),
        ...(quote.sourceKind && { sourceKind: quote.sourceKind }),
        ...(quote.language && { language: quote.language }),
        ...(quote.start !== undefined && quote.end !== undefined && { start: quote.start, end: quote.end }),
        ...(quote.sourceAuthor && {
          sourceAuthor: quote.sourceAuthor.slice(0, quote.sourceKind === "file" ? 4096 : 200),
        }),
        ...(quote.sourceTime && { sourceTime: quote.sourceTime.slice(0, 100) }),
        ...(quote.pullRequest && { pullRequest: quote.pullRequest }),
      };
    });
}
