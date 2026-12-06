import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { formatBotQuestionAnswers, formatBotQuestionSelection } from "@canopy/domain/bot-chat";
import { Button, Field, IconButton, Notice } from "../../ui/components";
import { Swap } from "../../ui/MotionViews";
import { RequestHeader } from "../../ui/RequestHeader";
import { styles, useColors } from "../../ui/theme";
import { QuestionOption } from "../threads/questions/QuestionOption";

type Answer = { text: string; selected: readonly number[] };

const blank: Answer = { text: "", selected: [] };

type Draft = { step: number; answers: (Answer | undefined)[] };

// A virtualized chat row may unmount while its request is still open.
const BotQuestionDrafts = createContext<Map<string, Draft> | null>(null);

export function BotQuestionDraftProvider({
  approvals,
  children,
}: {
  approvals: readonly bots.BotApproval[];
  children: ReactNode;
}) {
  const [drafts] = useState(() => new Map<string, Draft>());
  useEffect(() => {
    const pending = new Set(
      approvals.filter((approval) => approval.status === "pending").map((approval) => approval.id),
    );

    for (const id of drafts.keys()) if (!pending.has(id)) drafts.delete(id);
  }, [approvals, drafts]);

  return <BotQuestionDrafts.Provider value={drafts}>{children}</BotQuestionDrafts.Provider>;
}

type WizardProps = { approval: bots.BotApproval; busy: boolean; onRespond: (approve: boolean, text: string) => void };

export function BotQuestionForm({
  readOnly,
  expired,
  ...props
}: WizardProps & { readOnly: boolean; expired: boolean }) {
  const c = useColors();
  const { approval } = props;

  if (!readOnly && !expired && approval.status === "pending") return <BotQuestionWizard key={approval.id} {...props} />;

  const answered = approval.status === "approved";

  return (
    <View style={{ gap: 8 }}>
      {answered && approval.sourceContext ? <Notice>{approval.sourceContext}</Notice> : null}
      <Text selectable style={[styles.body, { color: c.text }]}>
        {answered ? approval.answer : approval.prompt}
      </Text>
      {expired && <Notice>Expired. The bot no longer needs an answer.</Notice>}
      {approval.status === "discarded" && <Text style={[styles.meta, { color: c.muted }]}>Skipped</Text>}
    </View>
  );
}

function BotQuestionWizard({ approval, busy, onRespond }: WizardProps) {
  const c = useColors();
  const memory = useContext(BotQuestionDrafts);
  const [draft, setDraft] = useState<Draft>(() => memory?.get(approval.id) ?? { step: 0, answers: [] });
  const { questions } = approval;
  const { step, answers } = draft;
  const question = questions[step];
  const answer = answers[step] ?? blank;
  const last = step === questions.length - 1;

  const values = questions.map((item, index) => {
    const reply = answers[index];

    if (!reply) return "";

    if (item.multiple) return formatBotQuestionSelection(item.options, reply.selected, reply.text);

    const [option] = reply.selected;

    return option === undefined ? reply.text.trim() : item.options[option];
  });

  function summary(replies: (string | undefined)[]) {
    return replies.some((reply) => reply?.trim()) ? formatBotQuestionAnswers(questions, replies) : "";
  }

  const text = summary(values);
  const skipped = last ? summary(values.slice(0, step)) : "";
  const tooLong = last && text.length > 32_000;
  const skipTooLong = skipped.length > 32_000;

  function update(next: Draft) {
    memory?.set(approval.id, next);
    setDraft(next);
  }

  function edit(reply: Answer) {
    const next = [...answers];
    next[step] = reply;
    update({ step, answers: next });
  }

  function advance(skip: boolean) {
    if (busy) return;
    const next = [...answers];

    if (skip) next[step] = undefined;

    if (!last) {
      update({ step: step + 1, answers: next });

      return;
    }

    const reply = skip ? skipped : text;

    if (reply.length <= 32_000) onRespond(Boolean(reply), reply);
  }

  if (!question) return null;

  return (
    <View style={{ gap: 8 }}>
      <RequestHeader expiresAt={approval.expiresAt} pending>
        <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: c.muted }]}>
          Question {step + 1} of {questions.length}
        </Text>
      </RequestHeader>
      {approval.sourceContext ? <Notice>{approval.sourceContext}</Notice> : null}
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        <Text selectable accessibilityRole="header" style={[styles.label, { flex: 1, color: c.text }]}>
          {question.question}
        </Text>
        <IconButton
          icon="x-mark"
          label="Dismiss questions"
          size="sm"
          disabled={busy}
          onPress={() => onRespond(false, "")}
        />
      </View>
      <Swap value={String(step)}>
        <BotQuestionFields question={question} answer={answer} disabled={busy} edit={edit} />
      </Swap>
      {(tooLong || skipTooLong) && <Notice error>Shorten your answers to fit the 32,000-character limit.</Notice>}
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        <Button
          size="sm"
          title="Back"
          variant="ghost"
          disabled={busy || step === 0}
          onPress={() => update({ ...draft, step: step - 1 })}
        />
        <View style={{ flex: 1 }} />
        <Button
          size="sm"
          title={last && skipped ? "Skip and send" : "Skip"}
          disabled={busy || skipTooLong}
          onPress={() => advance(true)}
        />
        <Button
          size="sm"
          title={last ? "Send" : "Next"}
          variant="primary"
          busy={busy}
          disabled={busy || !values[step] || tooLong}
          onPress={() => advance(false)}
        />
      </View>
    </View>
  );
}

function BotQuestionFields({
  question,
  answer,
  disabled,
  edit,
}: {
  question: bots.BotQuestion;
  answer: Answer;
  disabled: boolean;
  edit: (reply: Answer) => void;
}) {
  const c = useColors();
  const { multiple, options } = question;

  function choose(index: number) {
    if (!multiple) {
      edit({ text: "", selected: [index] });

      return;
    }

    const selected = answer.selected.includes(index)
      ? answer.selected.filter((option) => option !== index)
      : [...answer.selected, index];

    edit({ ...answer, selected });
  }

  return (
    <View style={{ gap: 8 }}>
      {multiple && options.length > 0 && <Text style={[styles.meta, { color: c.muted }]}>Select all that apply.</Text>}
      <View accessibilityRole={multiple ? undefined : "radiogroup"}>
        {options.map((option, index) => (
          <QuestionOption
            key={index}
            option={{ label: option, description: "" }}
            multiple={multiple}
            recommended={false}
            checked={answer.selected.includes(index)}
            disabled={disabled}
            onSelect={() => choose(index)}
          />
        ))}
      </View>
      <Field
        label="Your answer"
        hideLabel
        placeholder={options.length ? (multiple ? "Add your own answer" : "Or type your own answer") : "Your answer"}
        value={answer.text}
        editable={!disabled}
        multiline
        maxLength={32000}
        onChangeText={(text) => edit({ text, selected: multiple ? answer.selected : [] })}
      />
    </View>
  );
}
