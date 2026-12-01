import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ChatMessageView, ParticipantView } from "@canopy/domain/bot-chat";
import { Icon } from "../../ui/Icon";
import { Markdown } from "../../ui/markdown";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { MascotAvatar } from "./BotAvatar";
import { botInk } from "./bot-ink";
import { MessageSpans, mentionElements } from "../composer/MessageText";
import { QuotePreview } from "../quotes/QuotePreview";
import { ChatMessageActions, type SetMessageReaction } from "./ChatMessageActions";
import { MessageAttachments } from "../attachments/MessageAttachments";
import { useClock } from "../settings/display";

/**
 * One message in a run (web: ChatBubble, MessageRow). Bots write markdown on soft grey; your messages are plain text
 * on the dark neutral (light in dark mode), on the right. Corners facing the rest of the run are tighter. Group and
 * watched chats add an avatar beside the last bubble and the sender's name above the first; a 1:1 chat has neither.
 */
export function ChatBubble({
  message,
  sender,
  mine,
  first,
  last,
  showName,
  gutter,
  onReply,
  onSetReaction,
}: {
  message: ChatMessageView;
  sender: ParticipantView | undefined;
  mine: boolean;
  first: boolean;
  last: boolean;
  showName: boolean;
  gutter: boolean;
  onReply?: ((message: ChatMessageView) => void) | undefined;
  onSetReaction?: SetMessageReaction | undefined;
}) {
  const c = useColors();
  const [actions, setActions] = useState(false);
  const rose = useTone("rose").text;
  const sentAt = message.delivery ? undefined : message.at;
  const end = mine;
  const tight = 6;

  const accessibleText = [...(message.quotes ?? []).flatMap((q) => [q.text, q.comment]), message.text]
    .filter(Boolean)
    .join("\n");

  const corners = {
    borderRadius: 20,
    ...(!first && (end ? { borderTopRightRadius: tight } : { borderTopLeftRadius: tight })),
    ...(!last && (end ? { borderBottomRightRadius: tight } : { borderBottomLeftRadius: tight })),
  };

  return (
    <View style={{ flexDirection: end ? "row-reverse" : "row", alignItems: "flex-end", gap: 8 }}>
      {!mine && gutter && (
        <View style={{ width: 28 }}>
          {last && sender && (
            <MascotAvatar id={sender.id} name={sender.name} shape={sender.shape} color={sender.color} size={28} />
          )}
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 4, alignItems: end ? "flex-end" : "flex-start" }}>
        {showName && sender && (
          <Text
            style={[
              styles.meta,
              { paddingHorizontal: 12, fontFamily: font.medium, color: botInk(sender.color, c.dark, c.muted) },
            ]}
          >
            {sender.name}
          </Text>
        )}
        {message.replyTo && (
          <View
            style={[
              styles.row,
              { gap: 6, maxWidth: "85%", paddingHorizontal: 12, flexDirection: end ? "row-reverse" : "row" },
            ]}
          >
            <Icon name="arrow-uturn-left" size={14} color={c.faint} />
            <Text numberOfLines={1} style={[styles.meta, { flexShrink: 1, color: c.muted }]}>
              {message.replyTo.excerpt}
            </Text>
          </View>
        )}
        <Pressable
          accessibilityLabel={`${mine ? "You" : (sender?.name ?? "Unknown")}: ${accessibleText}`}
          accessibilityState={{ busy: message.delivery === "sending" }}
          accessibilityHint={
            message.reactions && !mine && onSetReaction
              ? "Long press to react or open message actions"
              : "Long press for message actions"
          }
          onLongPress={() => setActions(true)}
          accessibilityActions={[{ name: "activate", label: "Message actions" }]}
          onAccessibilityAction={() => setActions(true)}
          style={[
            corners,
            {
              maxWidth: "85%",
              paddingHorizontal: 16,
              paddingVertical: 8,
              backgroundColor: mine ? c.botUserBubble : c.botBubble,
              opacity: message.delivery === "sending" ? 0.6 : 1,
            },
          ]}
        >
          <MessageBody message={message} mine={mine} />
        </Pressable>
        {message.attachments?.length ? (
          <MessageAttachments files={message.attachments} pending={message.delivery === "sending"} />
        ) : null}
        <ChatMessageActions
          message={message}
          mine={mine}
          onSetReaction={onSetReaction}
          visible={actions}
          onClose={() => setActions(false)}
          onReply={onReply ? () => onReply(message) : undefined}
        />
        {sentAt && <MessageTime at={sentAt} end={end} />}
        {message.delivery === "failed" && (
          <View style={[styles.row, { gap: 4, paddingHorizontal: 12 }]}>
            <Icon name="exclamation-circle" size={14} color={rose} />
            <Text style={[styles.meta, { color: rose }]}>Not sent</Text>
          </View>
        )}
      </View>
    </View>
  );
}

function MessageTime({ at, end }: { at: Date; end: boolean }) {
  const c = useColors();
  const clock = useClock();

  return (
    <Text
      style={[
        styles.meta,
        { color: c.muted, maxWidth: "100%", paddingHorizontal: 12, textAlign: end ? "right" : "left" },
      ]}
    >
      {clock.messageTime(at)}
    </Text>
  );
}

function MessageBody({ message, mine }: { message: ChatMessageView; mine: boolean }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ gap: 8 }}>
      {message.quotes
        ?.filter((q) => q.start === undefined)
        .map((quote, index) => (
          <QuotePreview key={index} quote={quote} mine={mine} />
        ))}
      {mine || message.senderId === "channel" ? (
        <Text style={[type.body, { color: mine ? c.botUserText : c.text }]}>
          <MessageSpans value={{ text: message.text, mentions: message.mentions ?? [], quotes: message.quotes }} />
        </Text>
      ) : (
        <Markdown
          selectable={false}
          text={message.text}
          elements={mentionElements(message.text, message.mentions ?? [], undefined, message.quotes)}
        />
      )}
    </View>
  );
}
