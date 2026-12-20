import { useEffect, useState, useSyncExternalStore } from "react";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { ChatMessageView } from "@canopy/domain/bot-chat";
import { markdownText } from "@canopy/domain/markdown";
import { QUOTE_LIMITS } from "@canopy/domain";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";
import { useMessageDraft } from "../composer/useMessageDraft";
import { useQuoteDraft } from "../quotes/useQuoteDraft";
import type { BotComposerState } from "./composer-state";

export function useBotMessage(
  state: BotComposerState,
  live: boolean,
  lastSentId: string | undefined,
  onSend: () => void,
  sourceName = "Bot",
) {
  const { client, online } = useSession();
  const { id } = state;
  const active = useAppActive();
  useSyncExternalStore(state.subscribe, state.snapshot);
  const draft = useMessageDraft({ value: state.value, files: state.files, botId: id, onChange: state.changed });
  const busy = state.sending;
  const [error, setError] = useState("");
  const quoteDraft = useQuoteDraft(() => state.sending, {}, draft);
  const { quotes } = quoteDraft;
  useEffect(() => {
    if (online && live && active) void state.sync.load();
  }, [state, online, live, active, lastSentId]);

  useEffect(() => {
    if (active) return () => state.sync.flushPending();
  }, [state, active]);

  async function send() {
    const { text, mentions, attachmentIds, quotes: sentQuotes } = draft.outgoing();

    if (
      (!text && !quotes.length && !attachmentIds.length) ||
      state.sending ||
      draft.files.blocker ||
      !client ||
      !online ||
      !live ||
      !state.sync.loaded
    )
      return;
    state.persist();
    state.sending = true;
    state.notify();
    onSend();
    setError("");

    try {
      const saved = await state.sync.outgoing();
      await client.api.sendBotMessage(
        {
          botId: id,
          text,
          mentions,
          quotes: sentQuotes,
          attachmentIds,
          clientRequestId: saved.clientRequestId,
          draftRevision: saved.revision,
        },
        { timeoutMs: 20_000 },
      );
      draft.clear();
      quoteDraft.clear();
      await state.sync.sent(saved);
    } catch {
      if (!state.sync.error) setError("Could not confirm delivery. Retry this message unchanged to send it only once.");
    } finally {
      state.sending = false;
      state.notify();
    }
  }

  function reply(message: ChatMessageView) {
    if (!live || state.sending) return;

    if (quotes.length >= QUOTE_LIMITS.maxQuotes) {
      setError("A message can carry up to 20 quotes. Remove a quote to add another.");

      return;
    }

    const text =
      message.senderId === "me" || message.senderId === "channel" ? message.text : markdownText(message.text);

    if (!text.trim()) return;

    if (text.length > QUOTE_LIMITS.maxTextChars) {
      setError("This message is too long to quote. Copy it and shorten the passage.");

      return;
    }

    quoteDraft.add(
      create(ui.QuoteSchema, {
        text,
        sourceItemId: message.id,
        sourceThreadId: id,
        sourceKind: "agent_message",
        sourceAuthor:
          message.senderId === "me"
            ? "You"
            : message.senderId === "channel"
              ? (message.messengerLabel ?? "Messenger")
              : sourceName,
        sourceTime: message.at?.toLocaleString() ?? "",
      }),
    );
  }

  return {
    draft,
    quotes,
    quoteDraft,
    busy,
    error: state.sync.error || error,
    draftAction: state.sync.error && (state.sync.conflict ? "Load saved draft" : "Retry"),
    loaded: state.sync.loaded,
    reloadDraft: () => {
      setError("");

      if (state.sync.conflict) void state.sync.reload();
      else void state.sync.load();
    },
    setError,
    send,
    reply,
    setReaction:
      client && online && live
        ? async (messageId: string, emoji: string, active: boolean) => {
            await client.api.setBotMessageReaction({ botId: id, messageId, emoji, active }, { timeoutMs: 20_000 });
          }
        : undefined,
  };
}
