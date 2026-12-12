import type { ui } from "@canopy/contracts";
import { includesRevision, isSavableReply, revisionQuote } from "@canopy/client-state/saved-replies";
import { QUOTE_LIMITS } from "@canopy/domain";
import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { itemContents } from "../item-content-cache.ts";
import { openProjectMessage } from "../project-message-jump.svelte.ts";
import type { ThreadState } from "../thread-state.svelte.ts";
import { savedReplies } from "./saved-replies.svelte.ts";

function unavailable() {
  void savedReplies.reload().catch(() => {});
  toast("Could not open this reply. Check Review later and try again.", { tone: "error" });
}

/** Only this local action can insert a quote. Routes and history entries carry no draft edits. */
export function openSavedReply(reply: ui.SavedReply, revise: boolean) {
  const { threadId, turnId, itemId } = reply;

  return openProjectMessage({
    threadId,
    sourceThreadId: threadId,
    turnId,
    itemId,
    onUnavailable: unavailable,
    onRevealed(view) {
      if (revise) quoteReply(view, reply);
    },
  });
}

function appendRevision(reply: ui.SavedReply, text: string) {
  const drafts = useQuoteDrafts();
  const quotes = drafts.list(reply.threadId);

  if (includesRevision(quotes, reply)) return toast("This request is already in your draft.", { tone: "info" });

  if (quotes.length >= QUOTE_LIMITS.maxQuotes)
    return toast("Quote limit reached. Remove a quote and try again.", { tone: "error" });

  if (!drafts.append(reply.threadId, revisionQuote(reply, text)))
    toast("Could not add the quote. Open the message composer and try again.", { tone: "error" });
}

function quoteReply(view: ThreadState, reply: ui.SavedReply) {
  const { threadId, turnId, itemId } = reply;
  const entry = view.ownEntries.find((row) => row.id === itemId && row.turnId === turnId);

  if (!entry) return unavailable();

  const item = itemContents.get(threadId, entry.contentRef) ?? (entry.contentRef ? undefined : entry.item);
  const thread = view.thread;

  if (
    !thread ||
    thread.id !== threadId ||
    thread.archivedAt ||
    thread.deletedAt ||
    thread.import?.mode === "history" ||
    thread.worktree?.removedAt ||
    thread.nodeId ||
    view.connection !== "live" ||
    !view.ownTurns.some((t) => t.id === turnId && !t.rewindId && !t.withdrawn) ||
    !savedReplies.data?.replies.some((r) => r.id === reply.id) ||
    !item ||
    item.itemId !== itemId ||
    !isSavableReply(item) ||
    item.content.case !== "agentMessage"
  )
    return unavailable();

  appendRevision(reply, item.content.value.text);
}
