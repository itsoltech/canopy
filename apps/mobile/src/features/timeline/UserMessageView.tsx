import { useCallback, useMemo, useState, useRef, type ComponentRef, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type PressableProps } from "react-native";
import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import type { MessageShortcut } from "@canopy/client-state/message-ranges";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { hasPlatformNote } from "@canopy/domain/platform";
import type { PromptShortcut } from "@canopy/domain/playful-prompts";
import { withoutIds } from "@canopy/domain/humanize";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "../../ui/Icon";
import { Spinner } from "../../ui/Badge";
import { styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { mentionElements } from "../composer/MessageText";
import { PromptHint } from "../playful/PromptHint";
import { Markdown } from "../../ui/markdown";
import { AgentSteer } from "./AgentSteer";
import { SenderLabel } from "./SenderLabel";
import { AgentMessageBubble } from "./AgentMessageBubble";
import { MessageAttachments } from "../attachments/MessageAttachments";
import { storedAttachmentKind } from "../attachments/attachment-display";
import { AttachmentViewer } from "../attachments/AttachmentViewer";
import { MessageQuotes } from "../quotes/MessageQuotes";
import { useMessageActions } from "./useMessageActions";
import { ThreadMessageSwipe } from "./ThreadMessageSwipe";

/** A line above a message: what happens to it (queued, steering into the turn, steered) (web: MessageNote). */
export interface MessageNote {
  readonly text: string;
  /** "spinner" while it is on its way. */
  readonly icon?: IconName | "spinner";
  readonly tone?: "neutral" | "amber";
  readonly answer?: boolean;
}

interface UserMessageProps {
  text: string;
  viaMcp?: boolean;
  shortcuts?: readonly MessageShortcut[] | undefined;
  note?: MessageNote | undefined;
  pending?: boolean;
  /** Files not placed in the text show as chips above it. */
  attachments?: readonly ui.Attachment[];
  quotes?: readonly ui.Quote[];
  mentions?: readonly Mention[];
  fromAgent?: boolean;
  sender?: ui.AgentSender | undefined;
  sourceThreadId?: string | undefined;
  /** First task or message, with its origin and hop count in the expanded header. */
  opening?: { label: string; botId: string };
  onEdit?: (() => void) | undefined;
  sentAt?: Timestamp | undefined;
}

/**
 * A message you (or another agent, over the agent bus) wrote: the input of a turn, or one steered into it (web:
 * UserMessageView). `note` says what happens to it; `pending` dims it until it reaches the agent. An agent's
 * message is violet and folds to its first line; `sender` names the thread or bot whose agent wrote it.
 */
export function UserMessageView({
  text,
  viaMcp = false,
  shortcuts,
  note,
  pending = false,
  attachments = [],
  quotes = [],
  mentions = [],
  fromAgent = false,
  sender,
  sourceThreadId,
  opening,
  onEdit,
  sentAt,
}: UserMessageProps) {
  const c = useColors();
  const [selected, setSelected] = useState<ui.Attachment>();
  const violet = useTone("violet");
  const amber = useTone("amber").text;
  const agent = Boolean(fromAgent || sender || sourceThreadId || opening);
  const placed = new Set(mentions.flatMap((m) => (m.kind === MentionKind.ATTACHMENT ? [m.name] : [])));
  const audioRef = useRef<((id: string) => void) | null>(null);

  const loose = attachments.filter(
    (a) => !placed.has(a.id) || storedAttachmentKind(a) === "image" || attachmentPreviewKind(a) === "audio",
  );

  const body = !opening && !mentions.length && hasPlatformNote(text) ? withoutIds(text) : text;

  const actions = useMessageActions(body, agent ? "agent_message" : "text_selection", {
    enabled: !pending,
    author: agent ? sender?.title || "Agent" : "You",
    at: sentAt,
    onEdit,
  });

  const color = note?.tone === "amber" ? amber : agent || note?.answer ? violet.text : c.muted;

  const icon =
    note?.icon === "spinner" ? (
      <Spinner color={color} />
    ) : opening || note || !sender?.botId ? (
      <Icon name={opening ? "arrow-turn-down-right" : (note?.icon ?? "sparkles")} size={14} color={color} />
    ) : null;

  const onAttachment = useCallback(
    (id: string) => {
      const file = attachments.find((item) => item.id === id);

      if (file && attachmentPreviewKind(file) === "audio") audioRef.current?.(id);
      else setSelected(file);
    },
    [attachments],
  );

  const hasContent = Boolean(body.trim() || quotes.length || onEdit);

  const files = loose.length > 0 && <MessageAttachments audioRef={audioRef} files={loose} pending={pending} />;

  const onLongPress = actions.available ? actions.openMenu : undefined;
  const bodyProps = { mentions, quotes, onAttachment, shortcuts, onLongPress };

  const content = <MessageBody text={body} color={agent || note?.answer ? violet.panel.text : c.text} {...bodyProps} />;

  const status = opening?.label ?? note?.text;

  const message =
    agent && status && !note?.answer ? (
      <AgentSteer
        sourceId={sender?.threadId || sourceThreadId || ""}
        sender={sender}
        botId={opening?.botId}
        text={body.trim() || quotes[0]?.text || attachments[0]?.name || ""}
        status={status}
        pending={pending}
        icon={icon}
        actions={actions.trigger}
        onActions={onLongPress}
      >
        {files}
        {hasContent && (
          <Pressable {...actions.trigger} ref={undefined} disabled={!actions.available}>
            {content}
          </Pressable>
        )}
      </AgentSteer>
    ) : (
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        {agent && note?.answer ? (
          <SenderLabel
            verb={note.text}
            threadId={sender?.threadId || sourceThreadId || ""}
            sender={sender}
            color={color}
            leading={sender?.botId ? undefined : icon}
          />
        ) : agent || note || viaMcp ? (
          <View style={[styles.row, { gap: 4, flexWrap: "wrap", justifyContent: "flex-end", maxWidth: "100%" }]}>
            {(agent || note) && icon}
            <Text accessibilityLiveRegion={pending ? "polite" : "none"} style={[styles.meta, { flexShrink: 1, color }]}>
              {[agent && "From an agent", viaMcp && "Via MCP", note?.text].filter(Boolean).join(" · ")}
            </Text>
          </View>
        ) : null}
        {files}
        {hasContent && agent ? (
          <AgentMessageBubble
            text={body || quotes[0]?.text || ""}
            rich={!!quotes.length}
            dim={pending}
            actions={actions.trigger}
          >
            {content}
          </AgentMessageBubble>
        ) : hasContent ? (
          <UserBubble actions={actions.trigger} answer={Boolean(note?.answer)} pending={pending}>
            {content}
          </UserBubble>
        ) : null}
      </View>
    );

  return (
    <>
      <ThreadMessageSwipe at={sentAt} onReply={actions.reply}>
        {message}
      </ThreadMessageSwipe>
      {actions.menu}
      {selected && <AttachmentViewer file={selected} onClose={() => setSelected(undefined)} />}
    </>
  );
}

type MessageBodyProps = {
  text: string;
  shortcuts: readonly MessageShortcut[] | undefined;
  mentions: readonly Mention[];
  quotes: readonly ui.Quote[];
  onAttachment: (id: string) => void;
  onLongPress: (() => void) | undefined;
  color?: string;
};

function MessageBody({ text, mentions, quotes, color, onAttachment, shortcuts, onLongPress }: MessageBodyProps) {
  const loose = quotes.filter((quote) => quote.start === undefined);
  const body = useRef<ComponentRef<typeof View>>(null);
  const [shown, setShown] = useState<{ shortcut: PromptShortcut; tap: { y: number; height: number } }>();

  const show = useCallback((shortcut: PromptShortcut, pageY: number) => {
    const box = body.current?.getBoundingClientRect();

    if (box) setShown({ shortcut, tap: { y: Math.max(0, pageY - box.top), height: box.height } });
  }, []);

  if (shown && !shortcuts?.includes(shown.shortcut)) setShown(undefined);

  const elements = useMemo(
    () => mentionElements(text, mentions, onAttachment, quotes, shortcuts && { shortcuts, show, onLongPress }),
    [text, mentions, onAttachment, quotes, shortcuts, show, onLongPress],
  );

  return (
    <View ref={body} style={{ gap: 8 }}>
      {loose.length ? <MessageQuotes quotes={loose} /> : null}
      {text.trim() ? <Markdown text={text} breaks color={color} selectable={false} elements={elements} /> : null}
      {shown && <PromptHint {...shown} text={text} onClose={() => setShown(undefined)} />}
    </View>
  );
}

const bubbleStyles = StyleSheet.create({
  user: {
    maxWidth: "85%",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
    borderBottomRightRadius: 6,
  },
});

function UserBubble({
  actions,
  answer,
  pending,
  children,
}: {
  actions: PressableProps;
  answer: boolean;
  pending: boolean;
  children: ReactNode;
}) {
  const c = useColors();
  const violet = useTone("violet");

  return (
    <Pressable
      {...actions}
      style={[
        bubbleStyles.user,
        answer
          ? { backgroundColor: violet.panel.background, borderColor: violet.panel.ring, borderWidth: 1 }
          : { backgroundColor: c.userBubble },
        pending && { opacity: 0.7 },
      ]}
    >
      {children}
    </Pressable>
  );
}
