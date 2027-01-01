import { useState, useCallback, useMemo, useSyncExternalStore, useEffect } from "react";
import type { bots } from "@canopy/contracts";
import {
  ChatEventGroups,
  answeredQuestions,
  attachmentLabels,
  entryAt,
  replacesChatTail,
  visibleChatRows,
  botEntries,
  botParticipant,
  entryId,
  layoutChat,
  type BotTimelineRow,
  type ParticipantView,
} from "@canopy/domain/bot-chat";
import { streamingText } from "@canopy/ui/streaming";
import { useArrivals } from "../../ui/MotionViews";
import { useClock } from "../settings/display";
import type { BotComposerState } from "./composer-state";
import { reconcilePending } from "./pending-messages";

const ME: ParticipantView = { id: "me", kind: "user", name: "You" };

function useChatArrivals(rows: readonly BotTimelineRow[], ready: boolean) {
  const keys = useMemo(() => rows.map((row) => row.id), [rows]);
  const arrival = useArrivals(keys, ready, { newestFirst: true });
  const latest = rows[0];
  const [tail, setTail] = useState(latest);
  const [replacement, setReplacement] = useState<string>();

  if (latest?.id !== tail?.id) {
    setTail(latest);
    setReplacement(latest && tail && replacesChatTail(latest, tail) ? latest.id : undefined);
  }

  return (key: string) => (key === replacement ? undefined : arrival(key));
}

function useOutgoingRows(composer: BotComposerState, messages: readonly bots.BotMessage[] | undefined) {
  const pending = useSyncExternalStore(composer.subscribe, composer.pending.snapshot);
  const remaining = useMemo(() => (messages ? reconcilePending(pending, messages) : pending), [pending, messages]);
  useEffect(() => composer.pending.reconcile(pending, remaining), [composer, pending, remaining]);

  return remaining;
}

export function useChatRows(
  conversation: bots.BotConversation | undefined,
  approvals: readonly bots.BotApproval[],
  known: readonly bots.Bot[],
  composer: BotComposerState,
) {
  const [groups] = useState(() => new ChatEventGroups());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());

  const bot = conversation?.bot;
  const pending = useOutgoingRows(composer, conversation?.messages);
  const clock = useClock();

  const entries = useMemo(() => {
    if (!conversation) return [];
    const visible = streamingText(conversation.streamingText, true);

    const saved = botEntries({
      ...conversation,
      approvals: [...approvals],
      streamingText: visible.trim() ? visible : "",
    });

    const last = saved.at(-1);
    const latest = last && entryAt(last);

    for (const { message } of pending) {
      // The phone clock may run behind the gateway.
      saved.push({
        kind: "message",
        message,
        positionAt: latest && message.at && latest > message.at ? latest : undefined,
      });
    }

    return saved;
  }, [conversation, approvals, pending]);

  const latestMessage = useMemo(
    () =>
      entries.findLast((entry) => entry.kind === "message" || (entry.kind === "event" && entry.event.changes?.length)),
    [entries],
  );

  const participants = useMemo(() => {
    const directory = new Map<string, ParticipantView>([
      [ME.id, ME],
      ...known.map((b) => [b.id, botParticipant(b)] as const),
    ]);

    if (bot) directory.set(bot.id, botParticipant(bot));

    return directory;
  }, [known, bot]);

  const layout = useMemo(
    () => (bot ? layoutChat({ entries, participants, me: ME.id, kind: "direct" }) : []),
    [bot, entries, participants],
  );

  const answers = useMemo(() => answeredQuestions(layout, bot?.id), [layout, bot?.id]);
  const fileLabels = useMemo(() => attachmentLabels(layout, clock.time, clock.messageTime), [layout, clock]);
  const grouped = useMemo(() => groups.layout(layout, (id) => answers.replies.has(id)), [layout, groups, answers]);
  const latestFirst = useMemo(() => visibleChatRows(grouped, open).reverse(), [grouped, open]);

  const toggle = useCallback((id: string) => {
    setOpen((previous) => {
      const next = new Set(previous);

      if (!next.delete(id)) next.add(id);

      return next;
    });
  }, []);

  const arrival = useChatArrivals(latestFirst, Boolean(conversation));

  return {
    arrival,
    answers,
    fileLabels,
    latestFirst,
    open,
    toggle,
    participants,
    last: entries.at(-1),
    messageEvent: latestMessage && entryId(latestMessage),
  };
}
