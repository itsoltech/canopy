import { create } from "@bufbuild/protobuf";
import { ItemStatus, ui, type Item } from "@canopy/contracts";
import { QUOTE_LIMITS } from "@canopy/domain";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";

/** Callers also check the owning thread and turn. The gateway rechecks the stored item. */
export function isSavableReply(item: Item): boolean {
  return (
    item.status === ItemStatus.COMPLETED &&
    !item.parentItemId &&
    item.content.case === "agentMessage" &&
    ["", "final_answer"].includes(item.content.value.phase) &&
    !!item.content.value.text.trim()
  );
}

const request = "Revise this reply.";

/** The source is the transcript, never the shorter preview from the list. */
export function revisionQuote(reply: ui.SavedReply, text: string): ui.Quote {
  const body = splitReplySuggestions(text).text.trim() || text.trim();
  const excerpt = body.slice(0, QUOTE_LIMITS.maxTextChars);

  return create(ui.QuoteSchema, {
    text: excerpt.replace(/[\uD800-\uDBFF]$/, ""),
    sourceKind: "agent_message_markdown",
    sourceThreadId: reply.threadId,
    sourceItemId: reply.itemId,
    comment: request,
  });
}

export function includesRevision(
  quotes: readonly Pick<ui.Quote, "sourceItemId" | "sourceThreadId" | "comment">[],
  reply: ui.SavedReply,
): boolean {
  return quotes.some(
    (quote) =>
      quote.sourceThreadId === reply.threadId && quote.sourceItemId === reply.itemId && quote.comment === request,
  );
}
