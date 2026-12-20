import { memo, useMemo, useState } from "react";
import { Pressable, Text, View, type ViewStyle, useWindowDimensions } from "react-native";
import { IconButton } from "../../ui/Button";
import { MentionKind, ui } from "@canopy/contracts";
import type { ChatMessageView, ParticipantView } from "@canopy/domain/bot-chat";
import { Icon } from "../../ui/Icon";
import { MessageSwipe } from "../../ui/MessageSwipe";
import { PickerAnchorContext, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { useAppearance } from "../../state/appearance";
import { Markdown } from "../../ui/markdown";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { MascotAvatar } from "./BotAvatar";
import { botInk } from "./bot-ink";
import { BubbleMentionColor } from "../composer/bubble-color";
import { MessageSpans, mentionElements } from "../composer/MessageText";
import { QuotePreview } from "../quotes/QuotePreview";
import { ChatMessageActions, type SetMessageReaction } from "./ChatMessageActions";
import { MessageAttachments } from "../attachments/MessageAttachments";
import { ChatMessageLinks } from "./ChatMessageLinks";
import { MessengerMessage } from "./MessengerMessage";
import { useClock } from "../settings/display";

// Mirrors --chat-bubble-width and --chat-user-bubble-width in the web layout.
function useBubbleWidth(mine: boolean): NonNullable<ViewStyle["maxWidth"]> {
  const { width } = useWindowDimensions();
  const { appearance } = useAppearance();

  if (mine) return width <= 576 ? "100%" : 576;

  if (width < 640) return "100%";

  return appearance.chatWidth === ui.ChatWidth.WIDE || appearance.chatWidth === ui.ChatWidth.FULL ? "92%" : "90%";
}

interface ChatBubbleProps {
  message: ChatMessageView;
  sender: ParticipantView | undefined;
  side: "start" | "end";
  mine: boolean;
  first: boolean;
  last: boolean;
  showName: boolean;
  gutter: boolean;
  swipe?: boolean;
  fileLabels?: ReadonlyMap<ui.Attachment, string> | undefined;
  replyToName?: string | undefined;
  onReply?: ((message: ChatMessageView) => void) | undefined;
  onSetReaction?: SetMessageReaction | undefined;
}

/**
 * One message in a run (web: ChatBubble, MessageRow). Bots write markdown on soft grey; your messages support fenced code
 * on the dark neutral (light in dark mode), on the right. Corners facing the rest of the run are tighter. Group and
 * watched chats add an avatar beside the last bubble and the sender's name above the first; a 1:1 chat has neither.
 */
export const ChatBubble = memo(function ChatBubble({
  message,
  sender,
  side,
  mine,
  first,
  last,
  showName,
  gutter,
  swipe = false,
  fileLabels,
  replyToName,
  onReply,
  onSetReaction,
}: ChatBubbleProps) {
  const clock = useClock();
  const [actions, setActions] = useState(false);
  const anchor = usePickerAnchor();
  const sentAt = message.delivery || message.publication ? undefined : message.at;
  const standalone = swipe && !message.messengerDirection && onlyFiles(message);
  const target = standalone ? { ...message, text: "", mentions: [] } : message;
  const reply = onReply && !message.delivery ? () => onReply(target) : undefined;
  const end = side === "end";
  const bubbleWidth = useBubbleWidth(mine);

  const canReact = !!message.reactions && !mine && !!onSetReaction;
  const showActions = !message.delivery && (!standalone || reply || canReact) ? () => setActions(true) : undefined;

  const supplements = (
    <BubbleSupplements
      message={message}
      end={end}
      botChat={swipe ? { labels: fileLabels, onLongPress: showActions } : undefined}
    />
  );

  const alignItems = end ? "flex-end" : "flex-start";
  const space = !mine && gutter ? avatarSpace : 0;

  const bubble = (
    <View style={[{ gap: 4, alignItems }, end ? { paddingEnd: space } : { paddingStart: space }]}>
      <BubbleHeading
        sender={sender}
        showName={showName}
        message={message}
        mine={mine}
        end={end}
        replyToName={replyToName}
        bubbleWidth={bubbleWidth}
      />
      <View style={{ alignSelf: "stretch", alignItems }}>
        {!mine && gutter && last && sender && <GutterAvatar sender={sender} end={end} />}
        {message.messengerDirection ? (
          <MessengerMessage
            ref={anchor}
            width={bubbleWidth}
            message={message}
            direction={message.messengerDirection}
            onActions={() => setActions(true)}
          >
            {message.text || message.quotes?.length ? <MessageBody message={message} mine={mine} /> : null}
            {supplements}
          </MessengerMessage>
        ) : standalone ? (
          <View style={[styles.row, { maxWidth: "100%", flexDirection: end ? "row-reverse" : "row", gap: 4 }]}>
            <View style={{ flexShrink: 1 }}>{supplements}</View>
            <View style={{ width: 40 }}>
              {showActions && (
                <IconButton
                  ref={anchor}
                  icon="ellipsis-horizontal"
                  label="Message actions"
                  onPress={showActions}
                  round
                />
              )}
            </View>
          </View>
        ) : (
          <TextBubble
            ref={anchor}
            message={message}
            sender={sender}
            mine={mine}
            end={end}
            first={first}
            last={last}
            maxWidth={bubbleWidth}
            canReact={canReact}
            onActions={showActions}
          />
        )}
      </View>
      {!standalone && !message.messengerDirection && supplements}
      <PickerAnchorContext value={anchor}>
        <ChatMessageActions
          message={target}
          mine={mine}
          onSetReaction={onSetReaction}
          visible={actions}
          onClose={() => setActions(false)}
          onReply={reply}
        />
      </PickerAnchorContext>
      {!swipe && sentAt && <MessageTime text={clock.messageTime(sentAt)} end={end} />}
      {swipe && message.delivery === "sending" && <MessageTime text="Sending…" end={end} sending />}
      {message.delivery === "failed" && <DeliveryFailure />}
    </View>
  );

  return swipe ? (
    <MessageSwipe
      time={sentAt && clock.time(sentAt)}
      onReply={message.text.trim() || standalone || message.quotes?.length || message.publication ? reply : undefined}
    >
      {bubble}
    </MessageSwipe>
  ) : (
    bubble
  );
});

/** A file badge alone would repeat the title above its own preview. Preserve surrounding text and quotes. */
function onlyFiles(message: ChatMessageView) {
  if (!message.attachments?.length || message.quotes?.length) return false;
  let cursor = 0;

  for (const mention of message.mentions ?? []) {
    if (
      mention.kind !== MentionKind.ATTACHMENT ||
      !message.attachments.some((file) => file.id === mention.name) ||
      message.text.slice(cursor, mention.start).trim()
    )
      return false;
    cursor = mention.end;
  }

  return !message.text.slice(cursor).trim();
}

const avatarSize = 28;
const avatarSpace = avatarSize + 8;

function GutterAvatar({ sender, end }: { sender: ParticipantView; end: boolean }) {
  const avatarTop = sender.kind === "bot" ? undefined : 0;

  return (
    <View
      style={[
        { position: "absolute", top: avatarTop, bottom: 0, justifyContent: "center" },
        end ? { end: -avatarSpace } : { start: -avatarSpace },
      ]}
    >
      <MascotAvatar id={sender.id} name={sender.name} shape={sender.shape} color={sender.color} size={avatarSize} />
    </View>
  );
}

function BubbleHeading({
  sender,
  showName,
  message,
  mine,
  end,
  replyToName,
  bubbleWidth,
}: Pick<ChatBubbleProps, "sender" | "message" | "mine" | "showName" | "replyToName"> & {
  end: boolean;
  bubbleWidth: ViewStyle["maxWidth"];
}) {
  const c = useColors();

  return (
    <>
      {showName && !message.messengerDirection && sender && (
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
            { gap: 6, maxWidth: bubbleWidth, paddingHorizontal: 12, flexDirection: end ? "row-reverse" : "row" },
            mine && { width: "85%" },
          ]}
        >
          <Icon name="arrow-uturn-left" size={14} color={c.faint} />
          <Text numberOfLines={1} style={[styles.meta, { flexShrink: 1, color: c.muted }]}>
            <Text style={{ fontFamily: font.medium }}>{replyToName ?? "Reply"}</Text>: {message.replyTo.excerpt}
          </Text>
        </View>
      )}
    </>
  );
}

function DeliveryFailure() {
  const rose = useTone("rose").text;

  return (
    <View style={[styles.row, { gap: 4, paddingHorizontal: 12 }]}>
      <Icon name="exclamation-circle" size={14} color={rose} />
      <Text style={[styles.meta, { color: rose }]}>Not sent</Text>
    </View>
  );
}

function BubbleSupplements({
  message,
  end,
  botChat,
}: {
  message: ChatMessageView;
  end: boolean;
  botChat: React.ComponentProps<typeof MessageAttachments>["botChat"];
}) {
  return (
    <>
      <ChatMessageLinks links={message.links} end={end} />
      {message.attachments?.length ? (
        <MessageAttachments
          files={message.attachments}
          botChat={botChat}
          pending={message.delivery === "sending"}
          align={end ? "end" : "start"}
        />
      ) : null}
    </>
  );
}

function TextBubble({
  ref,
  message,
  sender,
  mine,
  end,
  first,
  last,
  maxWidth,
  canReact,
  onActions,
}: {
  ref: PickerAnchor;
  message: ChatMessageView;
  sender: ParticipantView | undefined;
  mine: boolean;
  end: boolean;
  first: boolean;
  last: boolean;
  maxWidth: ViewStyle["maxWidth"];
  canReact: boolean;
  onActions: (() => void) | undefined;
}) {
  const c = useColors();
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
    <Pressable
      ref={ref}
      accessibilityLabel={`${mine ? "You" : (sender?.name ?? "Unknown")}: ${accessibleText}`}
      accessibilityState={{ busy: message.id.startsWith("stream:") || message.delivery === "sending" }}
      accessibilityHint={
        !onActions
          ? undefined
          : canReact
            ? "Long press to react or open message actions"
            : "Long press for message actions"
      }
      onLongPress={onActions}
      accessibilityActions={onActions && [{ name: "activate", label: "Message actions" }]}
      onAccessibilityAction={onActions}
      style={[
        corners,
        {
          maxWidth,
          paddingHorizontal: 16,
          paddingVertical: 8,
          backgroundColor: mine ? c.botUserBubble : c.botBubble,
        },
      ]}
    >
      <BubbleMentionColor.Provider value={mine ? c.botUserText : undefined}>
        <MessageBody message={message} mine={mine} />
      </BubbleMentionColor.Provider>
    </Pressable>
  );
}

function MessageTime({ text, end, sending = false }: { text: string; end: boolean; sending?: boolean }) {
  const c = useColors();

  return (
    <Text
      accessibilityLiveRegion={sending ? "polite" : undefined}
      style={[
        styles.meta,
        { color: c.muted, maxWidth: "100%", paddingHorizontal: 12, textAlign: end ? "right" : "left" },
      ]}
    >
      {text}
    </Text>
  );
}

const EMPTY_MENTIONS: NonNullable<ChatMessageView["mentions"]> = [];

function MessageBody({ message, mine }: { message: ChatMessageView; mine: boolean }) {
  const c = useColors();
  const type = useTypography();
  const plain = message.senderId === "channel" || (mine && !/^ {0,3}(?:`{3,}|~{3,})/m.test(message.text));
  const mentions = message.mentions ?? EMPTY_MENTIONS;

  const elements = useMemo(
    () => (plain ? undefined : mentionElements(message.text, mentions, undefined, message.quotes)),
    [plain, message.text, mentions, message.quotes],
  );

  return (
    <View style={{ gap: 8 }}>
      {message.quotes
        ?.filter((q) => q.start === undefined)
        .map((quote, index) => (
          <QuotePreview key={index} quote={quote} mine={mine} />
        ))}
      {plain ? (
        <Text style={[type.body, { color: mine ? c.botUserText : c.text }]}>
          <MessageSpans value={{ text: message.text, mentions, quotes: message.quotes }} />
        </Text>
      ) : (
        <Markdown
          fencedCodeOnly={mine}
          color={mine ? c.botUserText : undefined}
          selectable={false}
          text={message.text}
          streaming={message.id.startsWith("stream:")}
          elements={elements}
        />
      )}
    </View>
  );
}
