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
  lastSentSeq: bigint,
  onSend: () => void,
  sourceName = "Bot",
) {
  const { client, online } = useSession();
  const { id } = state;
  const active = useAppActive();
  useSyncExternalStore(state.subscribe, state.snapshot);

  const draft = useMessageDraft({
    value: state.value,
    files: state.files,
    botId: id,
    onChange: state.changed,
    filesLocked: () => state.sending,
  });

  const busy = state.sending;
  const [error, setError] = useState("");
  const quoteDraft = useQuoteDraft(() => state.sending, {}, draft);
  const { quotes } = quoteDraft;
  useEffect(() => {
    if (online && live && active) void state.sync.load();
  }, [state, online, live, active, lastSentSeq]);

  useEffect(() => {
    if (active) return () => state.sync.flushPending();
  }, [state, active]);

  async function send() {
    const outgoing = draft.outgoing();
    const { text, attachmentIds } = outgoing;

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
    setError("");

    const sending = state.send(outgoing, lastSentSeq, () => {
      draft.clear();
      quoteDraft.clear();
    });

    onSend();
    await sending;
  }

  function reply(message: ChatMessageView) {
    if (!live || state.sending) return;

    if (quotes.length >= QUOTE_LIMITS.maxQuotes) {
      setError("A message can carry up to 20 quotes. Remove a quote to add another.");

      return;
    }

    const text = replyText(message);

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

  const unconfirmed = state.pending.failed(state.sync.value.clientRequestId);

  return {
    draft,
    quotes,
    quoteDraft,
    busy,
    changeText: (next: string) => {
      if (!state.sending) draft.setText(next);
    },
    error:
      state.sync.error ||
      error ||
      (unconfirmed ? "Could not confirm delivery. Send again without editing to avoid duplicates." : ""),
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
  };
}

function replyText(message: ChatMessageView) {
  const body = message.senderId === "me" || message.senderId === "channel" ? message.text : markdownText(message.text);

  return body.trim()
    ? body
    : [
        ...(message.quotes ?? []).map((q) => q.text),
        ...(message.attachments ?? []).map((file) => file.name),
        ...(message.links ?? []).map((link) => link.title || link.url),
      ].join("\n");
}
