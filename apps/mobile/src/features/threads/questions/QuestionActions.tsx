import { View } from "react-native";
import { Button, Notice } from "../../../ui/components";
import { styles } from "../../../ui/theme";
import type { useQuestionDraft } from "./useQuestionDraft";

export function QuestionActions({
  draft,
  asynchronous,
}: {
  draft: ReturnType<typeof useQuestionDraft>;
  asynchronous: boolean;
}) {
  if (draft.done)
    return (
      <Notice>
        {draft.dismissed
          ? "Request dismissed. Check the thread for details."
          : "Answers sent. Check the thread for the answers."}
      </Notice>
    );

  return (
    <View style={[styles.row, { flexWrap: "wrap", gap: 12 }]}>
      {draft.questions.length > 1 && (
        <Button
          title="Back"
          size="sm"
          variant="ghost"
          disabled={draft.disabled || draft.step === 0}
          onPress={() => draft.setStep(draft.step - 1)}
        />
      )}
      {!draft.editor && (
        <Button
          title={draft.step + 1 < draft.questions.length ? "Submit and continue" : "Submit answer"}
          size="sm"
          variant="primary"
          disabled={draft.disabled || !draft.answer}
          busy={draft.busy}
          onPress={() => void draft.submit()}
        />
      )}
      <Button
        title="Skip question"
        size="sm"
        variant="ghost"
        disabled={draft.disabled}
        onPress={() => void draft.submit(true)}
      />
      {draft.questions.length > 1 && (
        <Button
          title="Skip all"
          hint="Skip every question, including those you already answered."
          size="sm"
          variant="ghost"
          disabled={draft.disabled}
          onPress={() => void draft.finish(true)}
        />
      )}
      {!asynchronous && (
        <Button
          title="Dismiss request"
          hint="Cancel the whole request."
          size="sm"
          variant="ghost"
          disabled={draft.disabled}
          onPress={() => void draft.finish(false, true)}
        />
      )}
    </View>
  );
}
