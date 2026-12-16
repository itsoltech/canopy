import { Suspense, useRef, useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { Question } from "@canopy/domain/questions";
import { Button } from "../../../ui/components";
import { PickerSheet } from "../../../ui/Picker";
import { usePickerAnchor } from "../../../ui/PickerPopover";
import { AttachButton, AttachmentChips } from "../../attachments/Attachments";
import { PasteTarget } from "../../attachments/FileIntake";
import { FixedComposer } from "../../composer/ComposerFold";
import { composerGeometry } from "../../composer/geometry";
import { useMessageDraft } from "../../composer/useMessageDraft";
import { QuoteEditor } from "../../quotes/QuoteEditor";
import { canSelect, PassageSelection } from "../../quotes/selection";
import { useQuoteDraft } from "../../quotes/useQuoteDraft";
import { ComposerBox } from "../ComposerBox";
import type { useQuestionDraft } from "./useQuestionDraft";

export type QuoteFromThread = (add: (quote: ui.Quote) => void) => void;

export function AnswerComposer({
  interaction,
  question,
  draft,
  onQuoteFromThread,
}: {
  interaction: ui.Interaction;
  question: Question;
  draft: ReturnType<typeof useQuestionDraft>;
  onQuoteFromThread?: QuoteFromThread;
}) {
  const { editor, disabled } = draft;
  const message = useMessageDraft(editor);
  const quotes = useQuoteDraft(() => disabled, {}, message);
  const [selecting, setSelecting] = useState(false);
  const label = question.options.length ? "Or write your own answer" : "Your answer";
  const canAttach = interaction.answerAttachments;
  const hasQuestion = Boolean(question.question.trim() || question.options.length);

  const { width, height, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => state.height);
  const available = height - keyboard;
  // Reserve room for sheet chrome, the send row and a scrollable question even with a long answer.
  const hasFiles = message.files.files.length > 0;
  const hideFiles = keyboard > 0 && available < 500 && hasFiles;
  const strip = !hideFiles && hasFiles ? 84 : 0;
  const maxInputHeight = Math.max(composerGeometry.input, Math.min(160, available - 336 - strip));

  const composer = (
    <ComposerBox
      label={label}
      placeholder={label}
      text={message.value.text}
      onChange={message.setText}
      maxInputHeight={maxInputHeight}
      badges={message.badges}
      answerAction={draft.step + 1 < draft.questions.length ? "continue" : "submit"}
      onSend={() => void draft.submit()}
      canSend={Boolean(draft.answer)}
      busy={draft.busy}
      disabled={disabled}
      shellCommands={false}
      readonly={disabled}
      top={!hideFiles && <AttachmentChips files={message.files.files} onRemove={message.remove} />}
      attachment={canAttach && <AttachButton draft={message.files} disabled={disabled} hitSlop={6} />}
      controls={
        <>
          <QuoteButtons
            compact={width < 380 || fontScale > 1.1 || hasFiles}
            disabled={disabled}
            question={hasQuestion ? () => setSelecting(true) : undefined}
            message={onQuoteFromThread ? () => onQuoteFromThread(quotes.add) : undefined}
          />
          {hideFiles && <Button title="Show files" size="sm" variant="ghost" onPress={Keyboard.dismiss} />}
        </>
      }
    />
  );

  return (
    <FixedComposer>
      <View pointerEvents={disabled ? "none" : "auto"}>
        {canAttach ? (
          <PasteTarget draft={message.files} disabled={disabled}>
            {composer}
          </PasteTarget>
        ) : (
          composer
        )}
      </View>
      {selecting && (
        <QuestionPassage
          interaction={interaction}
          question={question}
          onQuote={quotes.add}
          onClose={() => setSelecting(false)}
        />
      )}
    </FixedComposer>
  );
}

function QuoteButtons({
  compact,
  disabled,
  question,
  message,
}: {
  compact: boolean;
  disabled: boolean;
  question?: () => void;
  message?: () => void;
}) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const selected = useRef<(() => void) | undefined>(undefined);

  if (!compact || !message || !question)
    return (
      <>
        {question && <Button title="Quote question" size="sm" variant="ghost" disabled={disabled} onPress={question} />}
        {message && <Button title="Quote message" size="sm" variant="ghost" disabled={disabled} onPress={message} />}
      </>
    );

  return (
    <>
      <Button
        ref={anchor}
        title="Add quote"
        size="sm"
        variant="ghost"
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      <PickerSheet
        anchor={anchor}
        title="Add quote"
        visible={open}
        onClose={() => setOpen(false)}
        onSelect={(value) => {
          selected.current = value === "question" ? question : message;
        }}
        onDismiss={() => {
          const action = selected.current;
          selected.current = undefined;
          action?.();
        }}
        sections={[
          {
            options: [
              { value: "question", label: "Quote question" },
              { value: "message", label: "Quote message" },
            ],
          },
        ]}
      />
    </>
  );
}

function QuestionPassage({
  interaction,
  question,
  onQuote,
  onClose,
}: {
  interaction: ui.Interaction;
  question: Question;
  onQuote: (quote: ui.Quote) => void;
  onClose: () => void;
}) {
  const text = [
    question.question,
    ...question.options.map(({ label, description }) => [label, description].filter(Boolean).join("\n")),
  ]
    .filter(Boolean)
    .join("\n\n");

  const quote = create(ui.QuoteSchema, {
    text,
    sourceKind: "text_selection",
    sourceAuthor: question.header || "Question",
    sourceThreadId: interaction.threadId,
    sourceItemId: interaction.itemId,
  });

  if (!canSelect) return <QuoteEditor quote={quote} onSave={onQuote} onClose={onClose} />;

  return (
    <Suspense fallback={null}>
      <PassageSelection text={text} onQuote={(value) => onQuote({ ...quote, text: value })} onClose={onClose} />
    </Suspense>
  );
}
