import { browserQuestion } from "../../../api/questions";
import { BrowserRequest } from "../../preview/BrowserRequest";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { Field, Notice } from "../../../ui/components";
import { Swap } from "../../../ui/MotionViews";
import { RequestHeader } from "../../../ui/RequestHeader";
import { font, styles, useColors } from "../../../ui/theme";
import { QuestionOption } from "./QuestionOption";
import { QuestionActions } from "./QuestionActions";
import { AnswerComposer } from "./AnswerComposer";
import { useQuestionDraft } from "./useQuestionDraft";

export function QuestionForm({
  interaction,
  draft,
  onOpenBrowser,
  pinned,
}: {
  onOpenBrowser?: () => void;
  pinned?: boolean;
  interaction: ui.Interaction;
  draft: ReturnType<typeof useQuestionDraft>;
}) {
  const c = useColors();
  const q = draft.question;

  if (!q) return <Notice>This request is no longer pending. Check the thread for details.</Notice>;

  if (browserQuestion(interaction))
    return (
      <View style={{ gap: 12 }}>
        {draft.done ? (
          <Notice>Request dismissed</Notice>
        ) : (
          <BrowserRequest
            key={interaction.requestId}
            threadId={interaction.threadId}
            handoffId={interaction.requestId}
            purpose={q.question}
            disabled={
              draft.disabled ||
              !interaction.asynchronous ||
              interaction.toolName !== "ask_user" ||
              interaction.routedTo !== "human"
            }
            onOpen={onOpenBrowser}
            onDismiss={() => void draft.finish(false, true)}
          />
        )}
        {draft.error && <Notice error={!draft.ended}>{draft.error}</Notice>}
        {!draft.online && <Notice>Reconnect to review the request.</Notice>}
      </View>
    );

  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.overlayMeta, { color: c.muted }]}>
        {interaction.asynchronous
          ? "The agent keeps working. Answer any time."
          : "The agent is waiting for your answers."}
      </Text>
      {interaction.routedTo === "parent" && (
        <Text style={[styles.overlayMeta, { color: c.muted }]}>The parent agent can answer. You can step in.</Text>
      )}
      <RequestHeader expiresAt={interaction.expiresAt} pending={!draft.done && interaction.status === "pending"}>
        <Text accessibilityRole="header" style={[styles.overlay, { color: c.text, fontFamily: font.medium }]}>
          {draft.questions.length > 1 ? `${draft.step + 1} of ${draft.questions.length} · ` : ""}
          {q.header || "Question"}
          {q.options.length > 0 && (
            <Text style={[styles.overlayMeta, { color: c.muted }]}>
              {q.kind === "multiple_choice" ? " · Choose any" : " · Choose one"}
            </Text>
          )}
        </Text>
      </RequestHeader>
      <Swap value={`${interaction.requestId}:${q.id}`}>
        <View style={{ gap: 8 }}>
          <Text selectable style={[styles.overlay, { color: c.text }]}>
            {q.question}
          </Text>
          <View accessibilityRole={q.kind === "single_choice" ? "radiogroup" : undefined}>
            {q.options.map((option) => (
              <QuestionOption
                key={option.label}
                option={option}
                multiple={q.kind === "multiple_choice"}
                checked={draft.labels.includes(option.label)}
                recommended={q.recommended === option.label}
                disabled={draft.disabled}
                onSelect={() => draft.select(option.label)}
              />
            ))}
          </View>
          {q.other && q.secret && (
            <Field
              label={q.options.length ? "Or type your own answer" : "Your answer"}
              value={draft.text}
              onChangeText={draft.setText}
              editable={!draft.disabled}
              secureTextEntry
              autoCorrect={false}
              autoComplete="off"
            />
          )}
          {!pinned && draft.editor && <AnswerComposer interaction={interaction} question={q} draft={draft} />}
        </View>
      </Swap>
      {draft.error ? <Notice error>{draft.error}</Notice> : null}
      {!draft.online && <Notice>Reconnect to send your answers. Your draft stays here.</Notice>}
      <QuestionActions draft={draft} asynchronous={interaction.asynchronous} />
    </View>
  );
}
