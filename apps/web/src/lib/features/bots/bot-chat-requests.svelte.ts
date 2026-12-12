import { create } from "@bufbuild/protobuf";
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
  canAct: boolean;
  live: boolean;
  snapshot: bots.BotConversation;
  /** Your messages the conversation already has. */
  sent: number;
  draft: BotComposerDraft;
}

const reactionError = "Could not save the reaction. Try again.";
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
export function pendingEntries(pending: readonly PendingMessage[], yours: readonly bots.BotMessage[]): ChatEntry[] {
  const unconfirmed = pending.filter((p) => !yours.slice(p.baseline).some((m) => sameMessage(m, p)));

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
  connection = $state("");
  sending = $state(false);
  retrying = $state(false);
  stopping = $state(false);
  answering = $state<Record<string, string>>({});

  constructor(
    private readonly read: () => BotChatContext,
    /** Marks a question the gateway reported as expired. */
    private readonly expire: (approvalId: string) => void,
  ) {}

  /** A newly opened bot starts without the previous one's requests. */
  reset() {
    this.pending = [];
    this.answering = {};
    this.connection = "";
    this.sending = false;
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

  requestRoutine = async (id: string, text: string, source: ui.Quote) => {
    const { canAct, view, draft, snapshot } = this.read();

    if (!canAct || this.sending || draft.sending || !hasRoutineSource(snapshot.messages, view.botId, source))
      return false;

    // This request has its own citation and must never acknowledge the chat composer revision.
    return this.deliver(view, { id, text, quotes: [source], mentions: [], attachments: [], revision: undefined });
  };

  send = () => {
    const { canAct, view, sent, draft } = this.read();

    if (!canAct) return;

    // The draft flush may finish after navigation. Delivery belongs to the bot selected now.
    return draft.send((text, mentions, quotes, attachments, requestId, revision) => {
      const item = {
        id: requestId,
        text,
        mentions,
        quotes,
        attachments,
        revision,
        at: new Date(),
        baseline: sent,
        failed: false,
      };

      if (view.active) this.pending = [...this.pending.filter((p) => p.id !== item.id), item];

      return this.deliver(view, item);
    });
  };

  resend = () => {
    const failed = this.pending.find((p) => p.failed);

    if (!failed) return;
    const { draft, view } = this.read();
    this.pending = this.pending.map((p) => (p === failed ? { ...p, failed: false } : p));
    void this.deliver(view, failed).then(async (accepted) => {
      if (accepted && draft.sync.value.clientRequestId === failed.id) await draft.sync.sent(draft.sync.value);
    });
  };

  private async reply(id: string, body: { approve: boolean; answer: string; ruleOptionId?: string }, mark: string) {
    const { canAct, snapshot, live, view } = this.read();

    if (!canAct || !canAnswerBotApproval(snapshot, id, live)) return;
    this.answering = { ...this.answering, [id]: mark };

    try {
      await requestJson(
        "POST",
        `/api/bot-approvals/${id}`,
        encode(
          bots.AnswerBotApprovalRequestSchema,
          create(bots.AnswerBotApprovalRequestSchema, { approvalId: id, ...body }),
        ),
      );
    } catch (cause) {
      if (!view.active) return;
      this.connection = cause instanceof Error ? cause.message : "Could not send your answer";

      if (this.connection.includes("This request expired.")) {
        this.expire(id);
        this.connection = expiredAnswer;
      }
    } finally {
      if (view.active) {
        const { [id]: _, ...rest } = this.answering;
        this.answering = rest;
      }
    }
  }

  answer = (id: string, option: string) => {
    const question = this.read().snapshot.approvals.find((a) => a.id === id);

    if (option === "discard") return this.reply(id, { approve: false, answer: "" }, option);

    const text = option.startsWith("text:")
      ? option.slice(5)
      : (question?.options[Number(option.replace("option:", ""))] ?? "");

    return this.reply(id, { approve: true, answer: text }, option);
  };

  approve = (id: string, choice: ApprovalAnswer) => {
    if (choice.approve)
      return this.reply(id, { approve: true, answer: "", ruleOptionId: choice.ruleOptionId }, "approve");

    return this.reply(id, { approve: false, answer: choice.edited ?? "" }, choice.edited ? "edit" : "discard");
  };

  retry = async () => {
    this.retrying = true;

    try {
      await requestJson("POST", `/api/bots/${this.read().botId}/retry`, {});
    } catch (cause) {
      this.connection = cause instanceof Error ? cause.message : "Could not retry";
    } finally {
      this.retrying = false;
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
    if (this.stopping) return;
    this.stopping = true;

    try {
      await requestJson("POST", `/api/bots/${this.read().botId}/interrupt`, {});
    } catch {
      this.connection = "Could not stop the reply. Check the connection and retry.";
    } finally {
      this.stopping = false;
    }
  };
}
