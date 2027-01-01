import { useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { QuestionView } from "@canopy/domain/bot-chat";
import { radius } from "@canopy/ui";
import { useAnchoredToggle } from "../../ui/feed-anchor";
import { Icon } from "../../ui/Icon";
import { Chevron } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { TimelineDisclosure } from "../timeline/TimelineDisclosure";
import { ChatCard } from "./ChatCard";

function InlineAnswer({ text, summary = false }: { text: string; summary?: boolean }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={[styles.row, s.inlineAnswer, { borderColor: c.line }]}>
      {!summary && (
        <Text style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.muted }]}>You</Text>
      )}
      <Text selectable style={[type.body, { color: c.text, flex: 1 }]}>
        {text}
      </Text>
    </View>
  );
}

export function AnsweredQuestion({
  question,
  linked,
  highlighted,
}: {
  question: QuestionView;
  linked: boolean;
  highlighted: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const heading = useRef<ComponentRef<typeof Text>>(null);

  // Older clients read the source as the first line of the prompt.
  const prefix = question.sourceContext && `${question.sourceContext}\n`;
  const prompt = prefix && question.prompt.startsWith(prefix) ? question.prompt.slice(prefix.length) : question.prompt;

  const answer = linked
    ? undefined
    : question.answer?.text || question.options.find((option) => option.id === question.answer?.optionId)?.label;

  // Batch replies normally include the numbered prompts. Older clients could send plain text instead.
  const summary =
    !!answer && !!question.questions?.length && question.questions.every((q) => answer.includes(q.question));

  useEffect(() => {
    if (!highlighted) return;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (enabled && heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
    });
  }, [highlighted]);

  return (
    <View>
      <ChatCard>
        {question.routineTitle && (
          <Text style={[type.small, { color: c.muted }]}>
            {`From ${question.routineKind === "trigger" ? "event trigger" : "routine"} “${question.routineTitle}”`}
          </Text>
        )}
        {question.sourceContext && (
          <Text selectable style={[type.small, { color: c.soft }]}>
            {question.sourceContext}
          </Text>
        )}
        <Text
          ref={heading}
          accessibilityRole="header"
          accessibilityLabel={linked ? `Answered question. ${prompt}` : undefined}
          selectable={!summary}
          style={[
            type.body,
            { color: summary ? c.text : c.soft },
            summary && weightedFont(type.body.fontFamily, "medium"),
          ]}
        >
          {summary ? "Your answers" : prompt}
        </Text>
        {answer && <InlineAnswer text={answer} summary={summary} />}
      </ChatCard>
      {highlighted && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, s.highlight, { backgroundColor: c.softAccent, borderColor: c.accent }]}
        />
      )}
    </View>
  );
}

export function AnswerBubble({
  answer,
  onJump,
}: {
  answer: { questionId: string; text: string };
  onJump: (id: string) => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={s.end}>
      <View style={[s.bubble, { backgroundColor: c.botUserBubble }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go to question for your answer"
          onPress={() => onJump(answer.questionId)}
          style={({ pressed }) => [styles.row, s.jump, { opacity: pressed ? 1 : 0.8 }]}
        >
          <Icon name="arrow-uturn-left" size={16} color={c.botUserText} />
          <Text
            style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.botUserText, flexShrink: 1 }]}
          >
            Your answer
          </Text>
        </Pressable>
        <Text selectable style={[type.body, { color: c.botUserText, paddingHorizontal: 16 }]}>
          {answer.text}
        </Text>
      </View>
    </View>
  );
}

/** When the gateway cannot link the continuation to a specific card, keep its original details available. */
export function QuestionContinuation({ prompt, answer }: { prompt: string; answer: string }) {
  const [open, setOpen] = useState(false);
  const { header, toggle } = useAnchoredToggle();
  const c = useColors();
  const type = useTypography();

  return (
    <View>
      <Animated.View ref={header} collapsable={false} style={s.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Question answered"
          accessibilityState={{ expanded: open }}
          onPress={() => toggle(() => setOpen((prev) => !prev))}
          style={({ pressed }) => [styles.row, s.disclosure, pressed && { backgroundColor: c.pressed }]}
        >
          <Text style={[type.small, { color: c.muted, flexShrink: 1 }]}>Question answered</Text>
          <Chevron open={open} size={14} color={c.muted} />
        </Pressable>
      </Animated.View>
      <TimelineDisclosure open={open} style={s.details}>
        <Text selectable style={[type.body, { color: c.soft }]}>
          {prompt}
        </Text>
        <InlineAnswer text={answer} />
      </TimelineDisclosure>
    </View>
  );
}

const s = StyleSheet.create({
  inlineAnswer: { alignItems: "baseline", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  highlight: { borderWidth: 2, borderRadius: radius.xl },
  end: { alignSelf: "flex-end", alignItems: "flex-end", width: "100%", maxWidth: 576 },
  bubble: { maxWidth: "100%", borderRadius: radius.bubble, paddingBottom: 8 },
  jump: { minHeight: 44, gap: 6, paddingHorizontal: 16, paddingTop: 8 },
  header: { alignSelf: "center", maxWidth: "100%" },
  disclosure: { minHeight: 44, paddingHorizontal: 8, borderRadius: radius.md },
  details: { gap: 8, paddingTop: 8, paddingHorizontal: 8 },
});
