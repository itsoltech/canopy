import { answerCard, approvalAnswer, questionAnswer } from "./card-answer.ts";
import { bots, ui, type Mention } from "@canopy/contracts";
import type { ChatEntry } from "@canopy/domain/bot-chat";
import { canAnswerBotApproval } from "@canopy/client-state/bot-snapshot";
import { mentionsToWire } from "#lib/features/mentions/wire.ts";
import { requestJson } from "#lib/shared/http.ts";
import { encode } from "#lib/shared/wire.ts";
import type { ApprovalAnswer } from "./components/ApprovalCard.svelte";
import { hasRoutineSource } from "./routine-request.ts";
import type { BotComposerDraft } from "./composer-draft.svelte.ts";

/** The bot page a request started on; its answer changes the page only while that bot is still shown. */
export interface BotPageView {
  botId: string;
  active: boolean;
}

interface OutgoingMessage {
  id: string;
  text: string;
  mentions: Mention[];
  quotes: ui.Quote[];
  attachments: ui.Attachment[];
  revision: bigint | undefined;
}

/** Your message until the conversation has it; a failed one keeps its request id for Retry. */
interface PendingMessage extends OutgoingMessage {
  at: Date;
  baseline: number;
  failed: boolean;
}

/** The page as the requests read it when they start. */
export interface BotChatContext {
  view: BotPageView;
  /** The bot the page was opened for (retry and interrupt). */
  botId: string;
  /** The live bot turn using Browser, Device or Desktop, even with its preview closed. */
  directTurnId: string | undefined;
  canAct: boolean;
  live: boolean;
  snapshot: bots.BotConversation;
  /** Your messages the conversation already has. */
  sent: number;
  draft: BotComposerDraft;
}

const stopError = "Canopy couldn’t confirm the bot stopped. Check the chat before trying again.";
const reactionError = "Canopy couldn’t confirm the reaction. Check the message before trying again.";
const answerError = "Canopy couldn’t confirm your answer. Check whether the bot still needs it.";
const retryError = "Canopy couldn’t confirm the retry. Check the chat before trying again.";
export const expiredAnswer = "This request expired. No answer was sent.";

const quotesKey = (quotes: ui.Quote[]) => JSON.stringify(quotes.map((q) => encode(ui.QuoteSchema, q)));

const sameMessage = (m: bots.BotMessage, p: PendingMessage) =>
  m.text === p.text &&
  m.attachments.map((a) => a.id).join() === p.attachments.map((a) => a.id).join() &&
  quotesKey(m.quotes) === quotesKey(p.quotes) &&
  m.mentions.length === p.mentions.length &&
  m.mentions.every(
    (mention, index) =>
      mention.name === p.mentions[index]?.name &&
      mention.start === p.mentions[index]?.start &&
      mention.end === p.mentions[index]?.end,
  );

/** Your pending messages the conversation does not show yet, as chat entries after its own. */
export function pendingEntries(
  pending: readonly PendingMessage[],
  yours: readonly bots.BotMessage[],
  draftId: string | undefined,
): ChatEntry[] {
  // A failed send is already visible in the editor until the owner changes the draft.
  const unconfirmed = pending.filter(
    (p) => !(p.failed && p.id === draftId) && !yours.slice(p.baseline).some((m) => sameMessage(m, p)),
  );

  return unconfirmed.map((p): ChatEntry => ({
    kind: "message",
    message: {
      id: p.id,
      senderId: "me",
      at: p.at,
      text: p.text,
      mentions: p.mentions,
      quotes: p.quotes,
      attachments: p.attachments,
      delivery: p.failed ? "failed" : "sending",
    },
  }));
}

/** What you send from a bot page (messages, answers, reactions, retry, stop) and how each request is going. */
export class BotChatRequests {
  pending = $state<PendingMessage[]>([]);
  #actionError = $state("");
  sending = $state(false);
  retrying = $state(false);
  stopping = $state(false);
  answering = $state<Record<string, string>>({});

  constructor(
    private readonly read: () => BotChatContext,
    /** Marks a question the gateway reported as expired. */
    private readonly expire: (approvalId: string) => void,
  ) {}

  get connection() {
    // A lost response can follow a successful send. Retry keeps the request id.
    return (
      this.#actionError ||
      (this.pending.some((item) => item.failed)
        ? "Canopy couldn’t confirm delivery. Check the chat before sending again."
        : "")
    );
  }

  set connection(message: string) {
    this.#actionError = message;
  }

  /** A newly opened bot starts without the previous one's requests. */
  reset() {
    this.pending = [];
    this.answering = {};
    this.connection = "";
    this.sending = false;
    this.retrying = false;
    this.stopping = false;
  }

  private async deliver(view: BotPageView, item: OutgoingMessage) {
    if (view.active) this.sending = true;

    try {
      await requestJson("POST", `/api/bots/${view.botId}/messages`, {
        text: item.text,
        mentions: mentionsToWire(item.mentions),
        quotes: item.quotes.map((q) => encode(ui.QuoteSchema, q)),
        clientRequestId: item.id,
        attachmentIds: item.attachments.map((a) => a.id),
        draftRevision: item.revision?.toString(),
      });

      return true;
    } catch {
      if (view.active) this.pending = this.pending.map((p) => (p.id === item.id ? { ...p, failed: true } : p));

      return false;
    } finally {
      if (view.active) this.sending = false;
    }
  }

  requestRoutine = async (id: string, text: string, source?: ui.Quote) => {
    const { canAct, view, draft, snapshot } = this.read();

    if (
      !canAct ||
      this.sending ||
      draft.sending ||
      (source && !hasRoutineSource(snapshot.messages, view.botId, source))
    )
      return false;

    // A routine request must never acknowledge the chat composer revision.
    return this.deliver(view, {
      id,
      text,
      quotes: source ? [source] : [],
      mentions: [],
      attachments: [],
      revision: undefined,
    });
  };

  send = async () => {
    const { canAct, view, sent, draft } = this.read();

    if (!canAct || this.sending) return;
    const message = draft.prepare();

    if (!message) return;
    const item: PendingMessage = { ...message, at: new Date(), baseline: sent, failed: false, revision: undefined };

    // Show one message during both the draft write and the POST. Keep the saved draft intact for retry.
    draft.sending = true;
    this.pending = [...this.pending.filter((p) => p.id !== item.id), item];

    try {
      const saved = await draft.saveForSend(item.id);

      if (!saved) {
        if (view.active) this.pending = this.pending.filter((p) => p.id !== item.id);

        return;
      }

      // Navigation can finish before the draft save. Send to the original bot.
      const outgoing = { ...item, id: saved.clientRequestId, revision: saved.revision };

      if (view.active) this.pending = this.pending.map((p) => (p.id === item.id ? outgoing : p));

      if (await this.deliver(view, outgoing)) await draft.sync.sent(saved);
    } finally {
      draft.sending = false;
    }
  };

  resend = () => {
    const failed = this.pending.find((p) => p.failed);
    const { canAct, draft, view } = this.read();

    if (!failed || !canAct || this.sending || draft.sending) return;
    draft.persist();

    // Retry through the normal send path only when the editor still contains this request.
    if (draft.sync.value.clientRequestId === failed.id) return this.send();
    this.pending = this.pending.map((p) => (p === failed ? { ...p, failed: false } : p));
    void this.deliver(view, failed);
  };

  private async reply(request: bots.AnswerBotApprovalRequest, mark: string) {
    const id = request.approvalId;
    const { canAct, snapshot, live, view } = this.read();

    if (!canAct || !canAnswerBotApproval(snapshot, id, live)) return;
    this.answering = { ...this.answering, [id]: mark };

    try {
      await answerCard(request);

      if (view.active && this.connection === answerError) this.connection = "";
    } catch (cause) {
      if (!view.active) return;

      if (cause instanceof Error && cause.message.includes("This request expired.")) {
        this.expire(id);
        this.connection = expiredAnswer;
      } else this.connection = answerError;
    } finally {
      if (view.active) {
        const { [id]: _, ...rest } = this.answering;
        this.answering = rest;
      }
    }
  }

  answer = (id: string, option: string) => {
    const question = this.read().snapshot.approvals.find((a) => a.id === id);

    if (question) return this.reply(questionAnswer(question, option), option);
  };

  approve = (id: string, choice: ApprovalAnswer) =>
    this.reply(approvalAnswer(id, choice), choice.approve ? "approve" : choice.edited ? "edit" : "discard");

  retry = async () => {
    const { view, botId, canAct } = this.read();

    if (this.retrying || !canAct || !view.active) return;

    if (this.connection === retryError) this.connection = "";
    this.retrying = true;

    try {
      await requestJson("POST", `/api/bots/${botId}/retry`, {});
    } catch {
      if (view.active) this.connection = retryError;
    } finally {
      if (view.active) this.retrying = false;
    }
  };

  setReaction = async (messageId: string, emoji: string, active: boolean) => {
    const { canAct, view } = this.read();

    if (!canAct) return;

    try {
      await requestJson("PUT", `/api/bots/${view.botId}/messages/${encodeURIComponent(messageId)}/reactions`, {
        emoji,
        active,
      });

      if (view.active && this.connection === reactionError) this.connection = "";
    } catch {
      if (view.active) this.connection = reactionError;
    }
  };

  interrupt = async () => {
    const { view, botId, directTurnId, canAct } = this.read();

    if (this.stopping || !view.active || !canAct) return;

    if (this.connection === stopError) this.connection = "";
    this.stopping = true;

    try {
      await requestJson("POST", `/api/bots/${encodeURIComponent(botId)}/interrupt`, { expectedTurnId: directTurnId });
    } catch {
      if (view.active && this.read().directTurnId === directTurnId) this.connection = stopError;
    } finally {
      if (view.active) this.stopping = false;
    }
  };
}
