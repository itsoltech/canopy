import { equals } from "@bufbuild/protobuf";
import { MentionSchema, ui, type bots } from "@canopy/contracts";
import type { ChatMessageView } from "@canopy/domain/bot-chat";
import type { outgoingMessage } from "../composer/useMessageDraft";

type Outgoing = ReturnType<typeof outgoingMessage>;

interface Pending {
  after: bigint;
  message: ChatMessageView & Outgoing;
}

function matches(saved: bots.BotMessage, { after, message }: Pending) {
  return (
    saved.seq > after &&
    saved.senderId === "user" &&
    saved.kind === "message" &&
    saved.text === message.text &&
    saved.attachments.length === message.attachmentIds.length &&
    saved.attachments.every((file, i) => file.id === message.attachmentIds[i]) &&
    saved.quotes.length === message.quotes.length &&
    saved.quotes.every((quote, i) => equals(ui.QuoteSchema, quote, message.quotes[i])) &&
    saved.mentions.length === message.mentions.length &&
    saved.mentions.every((mention, i) => equals(MentionSchema, mention, message.mentions[i]))
  );
}

/** Only reconcile the display. The send RPC and draft revision remain authoritative for clearing the editor. */
export function reconcilePending(pending: readonly Pending[], messages: readonly bots.BotMessage[]) {
  if (!pending.length) return pending;
  let through = 0n;
  const remaining: Pending[] = [];

  for (const item of pending) {
    const saved = messages.find((m) => m.seq > through && matches(m, item));

    if (saved) through = saved.seq;
    else remaining.push(through > item.after ? { ...item, after: through } : item);
  }

  return remaining.length === pending.length ? pending : remaining;
}

interface Attempt {
  requestId: string;
  after: bigint;
}

export class PendingBotMessages {
  #retry: Attempt | undefined;
  #items: readonly Pending[] = [];

  constructor(private readonly notify: () => void) {}

  snapshot = () => this.#items;

  failed(requestId: string) {
    return this.#retry?.requestId === requestId;
  }

  begin(latest: bigint, outgoing: Outgoing, draft: bots.BotComposerDraft) {
    const { clientRequestId: requestId } = draft;
    // A retry can reuse a saved message that arrived before the previous RPC failed.
    const after = this.#retry?.requestId === requestId ? this.#retry.after : latest;
    this.#retry = undefined;
    const id = `sending:${requestId}`;
    this.#items = [
      ...this.#items,
      {
        after,
        message: {
          ...outgoing,
          id,
          at: new Date(),
          senderId: "me",
          attachments: draft.attachments,
          delivery: "sending",
        },
      },
    ];
    this.notify();

    return { requestId, after };
  }

  reconcile(before: readonly Pending[], remaining: readonly Pending[]) {
    if (before !== this.#items || remaining === before) return;
    this.#items = remaining;
    this.notify();
  }

  finish(attempt: Attempt, result: "sent" | "unsaved" | "unconfirmed") {
    const item = this.#items.find((p) => p.message.id === `sending:${attempt.requestId}`);

    if (result === "unconfirmed") this.#retry = { ...attempt, after: item?.after ?? attempt.after };

    if (!item) return;

    // The RPC can return before the live conversation catches up. Bound the wait if the stream disconnects.
    const remove = () => {
      if (!this.#items.some((p) => p.message === item.message)) return;
      this.#items = this.#items.filter((p) => p.message !== item.message);
      this.notify();
    };

    if (result === "sent") setTimeout(remove, 15_000);
    else remove();
  }
}
