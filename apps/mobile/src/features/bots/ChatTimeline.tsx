import { FinishFinding } from "../bot-rooms/FinishFinding";
import { Button } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { memo, useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import {
  ChatEventGroups,
  visibleChatRows,
  botEntries,
  botParticipant,
  entryId,
  layoutChat,
  type ChatRow,
  type ChatMessageView,
  type ParticipantView,
} from "@canopy/domain/bot-chat";
import { streamingText } from "@canopy/ui/streaming";
import { ApprovalCard } from "./ApprovalCard";
import type { SetMessageReaction } from "./ChatMessageActions";
import { ChatBubble } from "./ChatBubble";
import { ChatDateLine, ChatErrorLine, ChatEventLine, ExchangeLine } from "./ChatRows";

const ME: ParticipantView = { id: "me", kind: "user", name: "You" };

/**
 * A bot chat's rows, laid out like the web (web: ChatTimeline, shared `layoutChat`): date lines, runs of bubbles,
 * bot ⇄ bot markers, events, failures and cards in time order. `approvals`: the cards shown (pending, or expired
 * while open). `known`: your other bots, for names and avatars in exchange lines.
 */
export function useChatRows(
  conversation: bots.BotConversation | undefined,
  approvals: readonly bots.BotApproval[],
  known: readonly bots.Bot[],
) {
  const [groups] = useState(() => new ChatEventGroups());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());

  const bot = conversation?.bot;

  const entries = useMemo(() => {
    if (!conversation) return [];
    const visible = streamingText(conversation.streamingText, true);

    return botEntries({ ...conversation, approvals: [...approvals], streamingText: visible.trim() ? visible : "" });
  }, [conversation, approvals]);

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

  const grouped = useMemo(() => {
    if (!bot) return [];

    return groups.layout(
      layoutChat({
        entries,
        participants,
        me: ME.id,
        kind: "direct",
      }),
    );
  }, [bot, entries, participants, groups]);

  const latestFirst = useMemo(() => visibleChatRows(grouped, open).reverse(), [grouped, open]);

  const toggle = useCallback((id: string) => {
    setOpen((previous) => {
      const next = new Set(previous);

      if (!next.delete(id)) next.add(id);

      return next;
    });
  }, []);

  return {
    latestFirst,
    open,
    toggle,
    participants,
    last: entries.at(-1),
    messageEvent: latestMessage && entryId(latestMessage),
  };
}

interface ChatRowViewProps {
  row: ChatRow;
  approvals: readonly bots.BotApproval[];
  participants: ReadonlyMap<string, ParticipantView>;
  firstRow: boolean;
  findings?: ui.BotFinishFinding[];
  onJump?: (id: string) => void;
  swipeMessages?: boolean;
  gutter?: boolean;
  readOnly?: boolean;
  onAnswer?: (request: bots.AnswerBotApprovalRequest) => Promise<bots.AnswerBotApprovalResponse>;
  onReply?: ((message: ChatMessageView) => void) | undefined;
  onSetReaction?: SetMessageReaction | undefined;
}

function sameParticipant(a: ParticipantView | undefined, b: ParticipantView | undefined): boolean {
  if (a === b) return true;

  if (!a || !b) return false;

  return a.id === b.id && a.name === b.name && a.color === b.color && a.shape === b.shape && a.kind === b.kind;
}

function sameList<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;

  if (!a?.length && !b?.length) return true;

  if (!a || !b || a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;

  return true;
}

function sameChatMessage(a: ChatMessageView, b: ChatMessageView): boolean {
  if (a === b) return true;

  return (
    a.id === b.id &&
    a.senderId === b.senderId &&
    a.text === b.text &&
    a.delivery === b.delivery &&
    a.messengerLabel === b.messengerLabel &&
    a.messengerDirection === b.messengerDirection &&
    a.at?.getTime() === b.at?.getTime() &&
    a.replyTo?.senderId === b.replyTo?.senderId &&
    a.replyTo?.excerpt === b.replyTo?.excerpt &&
    sameList(a.reactions, b.reactions) &&
    sameList(a.mentions, b.mentions) &&
    sameList(a.quotes, b.quotes) &&
    sameList(a.attachments, b.attachments) &&
    sameList(a.links, b.links)
  );
}

function sameChatRow(a: ChatRowViewProps, b: ChatRowViewProps): boolean {
  if (
    a.firstRow !== b.firstRow ||
    a.swipeMessages !== b.swipeMessages ||
    a.gutter !== b.gutter ||
    a.readOnly !== b.readOnly ||
    a.onAnswer !== b.onAnswer ||
    a.onReply !== b.onReply ||
    a.onSetReaction !== b.onSetReaction ||
    a.onJump !== b.onJump ||
    a.findings !== b.findings
  )
    return false;

  const left = a.row;
  const right = b.row;

  if (left === right) return a.approvals === b.approvals && a.participants === b.participants;

  if (left.kind !== right.kind || left.id !== right.id) return false;

  if (left.kind === "date" && right.kind === "date") return left.at.getTime() === right.at.getTime();

  if (left.kind === "unread") return true;

  if (left.kind === "message" && right.kind === "message") {
    const leftReplyName = left.message.replyTo ? a.participants.get(left.message.replyTo.senderId)?.name : undefined;
    const rightReplyName = right.message.replyTo ? b.participants.get(right.message.replyTo.senderId)?.name : undefined;

    return (
      left.side === right.side &&
      left.mine === right.mine &&
      left.first === right.first &&
      left.last === right.last &&
      left.showName === right.showName &&
      leftReplyName === rightReplyName &&
      sameParticipant(left.sender, right.sender) &&
      sameChatMessage(left.message, right.message)
    );
  }

  return false;
}

/** One laid-out row; spacing follows the web's (`pt-3` before a run or card, `pt-0.5` inside a run, dates `pt-6`). */
export const ChatRowView = memo(function ChatRowView({
  row,
  approvals,
  participants,
  firstRow,
  findings,
  onJump,
  swipeMessages = false,
  gutter = false,
  readOnly = false,
  onAnswer,
  onReply,
  onSetReaction,
}: ChatRowViewProps) {
  const c = useColors();
  const t = useTypography();

  switch (row.kind) {
    case "date":
      return (
        <View style={{ paddingTop: firstRow ? 0 : 24, paddingBottom: 8 }}>
          <ChatDateLine at={row.at} />
        </View>
      );
    case "unread":
      return null;
    case "event":
      return (
        <View style={{ paddingVertical: 8 }}>
          <ChatEventLine event={row.event} />
        </View>
      );
    case "exchanges":
      return (
        // Exchange and failure lines start past the avatar gutter (web: pl-9), also in a 1:1 chat.
        <View style={{ paddingVertical: 8, paddingLeft: 36 }}>
          <ExchangeLine segments={row.segments} />
        </View>
      );
    case "error":
      return (
        <View style={{ paddingTop: 12, paddingLeft: 36 }}>
          <ChatErrorLine error={row.error} sender={row.sender} readOnly={readOnly} />
        </View>
      );
    case "question":
    case "approval": {
      const approval = approvals.find((a) => a.id === row.id);

      return approval ? (
        <View style={{ paddingTop: 12 }}>
          <ApprovalCard approval={approval} readOnly={readOnly} onAnswer={onAnswer} />
        </View>
      ) : null;
    }

    default: {
      const correction = findings?.find((f) => f.correctionEntryId === row.message.id);

      return (
        <View style={{ paddingTop: row.first ? 12 : 2 }}>
          {correction && (
            <View style={{ gap: 4 }}>
              <Text style={[t.small, { color: c.muted }]}>Correction</Text>
              {correction.originalEntryId && onJump ? (
                <Button
                  size="sm"
                  variant="ghost"
                  title="View original reply"
                  onPress={() => onJump(correction.originalEntryId)}
                />
              ) : null}
            </View>
          )}
          <ChatBubble
            message={row.message}
            swipe={swipeMessages}
            sender={row.sender}
            side={row.side}
            mine={row.mine}
            first={row.first}
            last={row.last}
            showName={row.showName}
            gutter={gutter}
            replyToName={row.message.replyTo ? participants.get(row.message.replyTo.senderId)?.name : undefined}
            onSetReaction={readOnly ? undefined : onSetReaction}
            onReply={readOnly ? undefined : onReply}
          />
          {findings
            ?.filter((f) => f.originalEntryId === row.message.id)
            .map((f) => (
              <FinishFinding key={f.id} finding={f} currentEntryId={row.message.id} onJump={onJump} />
            ))}
        </View>
      );
    }
  }
}, sameChatRow);
