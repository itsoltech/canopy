import { FinishFinding } from "../bot-rooms/FinishFinding";
import { Button } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { memo } from "react";
import { Text, View } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import {
  privateQuestionReply,
  type ChatRow,
  type ChatMessageView,
  type ParticipantView,
} from "@canopy/domain/bot-chat";
import { MessageSwipe } from "../../ui/MessageSwipe";
import { useClock } from "../settings/display";
import { AnsweredQuestion, AnswerBubble, QuestionContinuation } from "./ChatAnswer";
import { ApprovalCard } from "./ApprovalCard";
import type { SetMessageReaction } from "./ChatMessageActions";
import { ChatBubble } from "./ChatBubble";
import { ChatDateLine, ChatErrorLine, ChatEventLine, ExchangeLine } from "./ChatRows";

interface ChatRowViewProps {
  row: ChatRow;
  approvals: readonly bots.BotApproval[];
  participants: ReadonlyMap<string, ParticipantView>;
  firstRow: boolean;
  findings?: ui.BotFinishFinding[];
  onJump?: (id: string) => void;
  swipeMessages?: boolean;
  linked?: boolean;
  highlighted?: boolean;
  answer?: { questionId: string; text: string } | undefined;
  fileLabels?: ReadonlyMap<ui.Attachment, string> | undefined;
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

function samePublication(a: ChatMessageView["publication"], b: ChatMessageView["publication"]): boolean {
  if (a === b) return true;

  if (!a || !b) return false;

  return (
    a.first === b.first &&
    a.last === b.last &&
    a.provider === b.provider &&
    a.accountName === b.accountName &&
    a.preview === b.preview &&
    a.rule?.id === b.rule?.id &&
    a.rule?.label === b.rule?.label
  );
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
    samePublication(a.publication, b.publication) &&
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
    a.linked !== b.linked ||
    a.highlighted !== b.highlighted ||
    a.answer !== b.answer ||
    (a.row.kind === "message" &&
      a.row.message.attachments?.some((file) => a.fileLabels?.get(file) !== b.fileLabels?.get(file))) ||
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

  if (left.kind === "date" && right.kind === "date")
    return left.at.getTime() === right.at.getTime() && left.afterPause === right.afterPause;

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

function EventRow({
  row,
  answer,
  onJump,
  direct,
}: {
  row: Extract<ChatRow, { kind: "event" }>;
  answer: ChatRowViewProps["answer"];
  onJump: ChatRowViewProps["onJump"];
  direct: boolean;
}) {
  const clock = useClock();

  if (answer && onJump)
    return (
      <View style={{ paddingTop: 12 }}>
        <MessageSwipe time={clock.time(row.event.at)}>
          <AnswerBubble answer={answer} onJump={onJump} />
        </MessageSwipe>
      </View>
    );
  const continuation = direct && privateQuestionReply(row.event);

  if (continuation) return <QuestionContinuation {...continuation} />;

  return (
    <View style={{ paddingVertical: 8 }}>
      <ChatEventLine event={row.event} />
    </View>
  );
}

/** Adjacent publications share one outline across virtual cells. Ordinary bubbles keep a gap within a run. */
export const ChatRowView = memo(function ChatRowView({
  row,
  approvals,
  participants,
  firstRow,
  findings,
  onJump,
  swipeMessages = false,
  linked = false,
  highlighted = false,
  answer,
  fileLabels,
  gutter = false,
  readOnly = false,
  onAnswer,
  onReply,
  onSetReaction,
}: ChatRowViewProps) {
  const c = useColors();
  const t = useTypography();
  const clock = useClock();

  switch (row.kind) {
    case "date":
      return (
        <View style={{ paddingTop: firstRow ? 0 : 24, paddingBottom: 8 }}>
          {swipeMessages ? (
            <Text style={[t.meta, { color: c.muted, textAlign: "center" }]}>
              {row.afterPause ? clock.time(row.at) : clock.day(row.at)}
            </Text>
          ) : (
            <ChatDateLine at={row.at} />
          )}
        </View>
      );
    case "unread":
      return null;
    case "event": {
      return <EventRow row={row} answer={answer} onJump={onJump} direct={swipeMessages} />;
    }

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
      if (swipeMessages && row.kind === "question" && row.question.answer?.text && !row.question.answer.skipped)
        return (
          <View style={{ paddingTop: 12 }}>
            <AnsweredQuestion question={row.question} linked={linked} highlighted={highlighted} />
          </View>
        );
      const approval = approvals.find((a) => a.id === row.id);

      return approval ? (
        <View style={{ paddingTop: 12 }}>
          <ApprovalCard approval={approval} readOnly={readOnly} onAnswer={onAnswer} />
        </View>
      ) : null;
    }

    default: {
      const correction = findings?.find((f) => f.correctionEntryId === row.message.id);
      const paddingTop = row.message.publication ? (row.first && !firstRow ? 24 : 0) : row.first ? 12 : 2;

      return (
        <View style={{ paddingTop }}>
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
            fileLabels={fileLabels}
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
