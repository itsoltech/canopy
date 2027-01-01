import { useContext, type ReactNode } from "react";
import { BubbleMentionColor } from "./bubble-color";
import { Linking, Text, type TextStyle } from "react-native";
import { router } from "expo-router";
import { messageRanges, type MessageShortcut } from "@canopy/client-state/message-ranges";
import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { citationTokenLabel, issueTrackerName, parseIssueUrl } from "@canopy/domain";
import type { InlineElements } from "../../ui/markdown";
import { font, useColors } from "../../ui/theme";
import { segmentsOf, type MessageValue, type Segment } from "./message-value";
import { SentShortcut, type ShortcutActions } from "../playful/prompt-renderer";
import { InlineCitation } from "../quotes/InlineCitation";

function issueLabel(mention: Mention) {
  const issue = mention.issue;

  return issue
    ? [
        issue.pullRequest ? "Pull request" : "Issue",
        mention.name,
        issue.title,
        issueTrackerName(issue.provider),
        issue.status,
      ]
        .filter(Boolean)
        .join(", ")
    : undefined;
}

export type BadgeTone = "uploading" | "failed" | undefined;

/**
 * A message's text with each mention drawn as a badge in place ("[photo.png]" on a tinted ground). Children of a
 * TextInput (the composer, the queue editor) or of a Text (a sent message): the characters stay the plain text.
 */
export function MessageSpans({
  value,
  from,
  tone,
  onQuote,
  renderText,
}: {
  value: MessageValue;
  from?: number;
  tone?: (mention: Mention) => BadgeTone;
  onQuote?: (quote: ui.Quote) => void;
  renderText?: ((segment: Segment) => ReactNode) | undefined;
}) {
  return segmentsOf(value, from).map((segment, index) =>
    segment.quote ? (
      onQuote ? (
        <MentionBadge
          key={index}
          text={segment.text}
          label={`Citation: ${citationTokenLabel(segment.quote)}`}
          onPress={() => onQuote(segment.quote!)}
        />
      ) : (
        <InlineCitation key={index} quote={segment.quote} />
      )
    ) : segment.mention ? (
      <MentionBadge
        key={index}
        text={segment.text}
        tone={tone?.(segment.mention)}
        label={issueLabel(segment.mention)}
      />
    ) : (
      <Text key={index}>{renderText?.(segment) ?? segment.text}</Text>
    ),
  );
}

/** One mention's placeholder as a badge, inside a line of text. */
export function MentionBadge({
  text,
  tone,
  onPress,
  label,
  role,
}: {
  text: string;
  tone?: BadgeTone;
  onPress?: (() => void) | undefined;
  label?: string | undefined;
  role?: "link" | undefined;
}) {
  const c = useColors();
  const bubbleColor = useContext(BubbleMentionColor);

  const style: TextStyle = {
    fontFamily: font.medium,
    color: tone === "failed" ? c.danger : tone === "uploading" ? c.muted : (bubbleColor ?? c.accent),
    backgroundColor: tone === "failed" ? c.inset : bubbleColor ? `${bubbleColor}1a` : c.softAccent,
  };

  return (
    <Text
      style={style}
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole={role ?? (onPress ? "button" : undefined)}
    >
      {text}
    </Text>
  );
}

/** Mentions, citations and Playful shortcuts inside a sent message's Markdown. */
export function mentionElements(
  text: string,
  mentions: readonly Mention[],
  onAttachment?: (id: string) => void,
  quotes: readonly ui.Quote[] = [],
  playful?: ShortcutActions & { shortcuts: readonly MessageShortcut[] },
): InlineElements | undefined {
  const ranges = messageRanges(text, { mentions, quotes }, playful?.shortcuts);

  if (ranges.length === 0) return undefined;

  return {
    ranges,
    render: (index) => {
      const element = ranges[index];

      if (!element) return null;

      if ("kind" in element) return playful && <SentShortcut text={text} shortcut={element} {...playful} />;

      if (element.quote) return <InlineCitation quote={element.quote} />;
      const mention = element.mention;

      if (!mention) return null;
      const marker = text.slice(mention.start, mention.end);

      if (mention.kind === MentionKind.THREAD && mention.name) {
        return (
          <MentionBadge
            text={marker}
            role="link"
            onPress={() => router.push({ pathname: "/thread/[id]", params: { id: mention.name } })}
          />
        );
      }

      const href = mention.kind === MentionKind.ISSUE ? parseIssueUrl(mention.path)?.href : undefined;

      return (
        <MentionBadge
          text={mention.issue?.pullRequest ? `PR · ${marker}` : marker}
          label={issueLabel(mention)}
          role={href ? "link" : undefined}
          onPress={
            href
              ? () => void Linking.openURL(href).catch(() => undefined)
              : mention.kind === MentionKind.ATTACHMENT && onAttachment
                ? () => onAttachment(mention.name)
                : undefined
          }
        />
      );
    },
  };
}
