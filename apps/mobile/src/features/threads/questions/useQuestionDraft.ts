import type { ComposerModelSelection } from "@canopy/client-state/composer-choices";
import { useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import type { UserAnswer } from "@canopy/domain";
import { currentAnswer } from "@canopy/domain/questions";
import { AnswerContentError } from "@canopy/client-state/question-answers";
import { answerQuestions, browserQuestion, mobileQuestions } from "../../../api/questions";
import type { SubmitInteraction } from "../useInteractionAnswer";
import { useSession } from "../../../state/session";
import { useAnswerComposers } from "./useAnswerComposers";

interface Draft {
  step: number;
  selected: Record<string, string[]>;
  texts: Record<string, string>;
  busy: boolean;
  done: boolean;
  dismissed: boolean;
  ended: boolean;
  error: string;
}

const empty: Draft = {
  step: 0,
  selected: {},
  texts: {},
  busy: false,
  done: false,
  dismissed: false,
  ended: false,
  error: "",
};

function answerError({ code, rawMessage }: ConnectError): Pick<Draft, "ended" | "error"> {
  if (rawMessage.startsWith("This request expired."))
    return { ended: true, error: "This request expired. No answer was sent." };

  if (code === Code.NotFound && rawMessage === "attachment not found")
    return { ended: false, error: "A file is no longer available. Remove it and attach it again." };

  if (rawMessage.startsWith("interaction is already ") || code === Code.NotFound)
    return { ended: true, error: "This request is no longer pending. Check the answers in the thread." };

  if (code === Code.InvalidArgument || code === Code.FailedPrecondition) {
    if (rawMessage.startsWith("Update the worker to attach files"))
      return { ended: false, error: "Update the worker to attach files, or remove the files and try again." };

    if (rawMessage.startsWith("This thread cannot accept files"))
      return { ended: false, error: "This thread cannot accept files right now. Remove the files or try again later." };

    if (/^Attach up to \d+ files across all answers\.$/.test(rawMessage)) return { ended: false, error: rawMessage };

    if (rawMessage.startsWith("the attachments are"))
      return { ended: false, error: "The files exceed the size limit. Remove some files and try again." };

    if (
      rawMessage.includes("attachment") ||
      rawMessage.endsWith("was already sent with another message") ||
      rawMessage.includes("file")
    )
      return { ended: false, error: "Could not attach the files. Remove them or attach them again." };

    return { ended: false, error: "Could not send your answers. Edit them and try again." };
  }

  return { ended: false, error: "Could not confirm your answers. Check your connection and try again." };
}

/** Drafts live above the single sheet: closing it, messaging and switching requests retain every step. */
export function useQuestionDraft(
  interaction: ui.Interaction | undefined,
  pendingIds: string[],
  { sendInteraction, modelSelection }: { sendInteraction?: SubmitInteraction; modelSelection?: ComposerModelSelection },
) {
  const { client, online, expired } = useSession();
  const pending = pendingIds.join(",");
  const [store, setStore] = useState<{ pending: string; drafts: Record<string, Draft> }>({ pending, drafts: {} });

  if (store.pending !== pending)
    setStore({
      pending,
      drafts: Object.fromEntries(Object.entries(store.drafts).filter(([id]) => pendingIds.includes(id))),
    });
  const responses = useRef<Record<string, Record<string, UserAnswer>>>({});
  const sending = useRef(new Set<string>());
  const key = interaction?.requestId ?? "";
  const draft = store.drafts[key] ?? empty;
  const questions = interaction ? mobileQuestions(interaction) : [];
  const question = questions[draft.step];
  const labels = question ? (draft.selected[question.id] ?? []) : [];

  const composers = useAnswerComposers(
    pending,
    key,
    interaction && question?.other && !question.secret && !browserQuestion(interaction) ? question.id : undefined,
  );

  const { editor } = composers;
  const value = editor?.value.current;
  const text = value?.text ?? (question ? (draft.texts[question.id] ?? "") : "");
  const hasContent = Boolean(editor?.files.current.length || value?.quotes?.length);

  const answer = question && !composers.blocked ? currentAnswer(question, labels, text, hasContent) : undefined;

  const disabled = !client || !online || draft.busy || draft.done || draft.ended || interaction?.status !== "pending";
  useEffect(() => {
    const ids = new Set(pending.split(","));

    for (const id of Object.keys(responses.current)) if (!ids.has(id)) delete responses.current[id];
  }, [pending]);

  function patch(change: Partial<Draft>) {
    setStore((previous) =>
      !previous.pending.split(",").includes(key)
        ? previous
        : {
            ...previous,
            drafts: { ...previous.drafts, [key]: { ...(previous.drafts[key] ?? empty), ...change } },
          },
    );
  }

  function select(label: string) {
    if (!question || disabled) return;
    patch({
      selected: {
        ...draft.selected,
        [question.id]:
          question.kind === "multiple_choice"
            ? labels.includes(label)
              ? labels.filter((value) => value !== label)
              : [...labels, label]
            : [label],
      },
    });
  }

  async function finish(skipAll = false, dismissed = false) {
    if (!client || !interaction || disabled || sending.current.has(key)) return;
    sending.current.add(key);
    patch({ busy: true, error: "" });

    const answers = questions.map((q): UserAnswer =>
      skipAll ? { id: q.id, kind: "skipped" } : (responses.current[key]?.[q.id] ?? { id: q.id, kind: "skipped" }),
    );

    try {
      const send = () =>
        answerQuestions(
          client.api,
          interaction,
          answers,
          dismissed,
          dismissed ? {} : composers.content(answers),
          modelSelection,
        );

      await (sendInteraction ? sendInteraction(send) : send());
      patch({ done: true, dismissed });
    } catch (failure) {
      if (failure instanceof AnswerContentError) {
        patch({ error: failure.message });

        return;
      }

      const e = ConnectError.from(failure);

      if (e.code === Code.Unauthenticated) await expired();
      else patch(answerError(e));
    } finally {
      sending.current.delete(key);
      patch({ busy: false });
    }
  }

  async function submit(skip = false) {
    if (!question || disabled) return;
    const response: UserAnswer | undefined = skip ? { id: question.id, kind: "skipped" } : answer;

    if (!response) return;
    Keyboard.dismiss();
    responses.current[key] = { ...responses.current[key], [question.id]: response };

    if (draft.step + 1 < questions.length) patch({ step: draft.step + 1 });
    else await finish();
  }

  return {
    ...draft,
    questions,
    question,
    labels,
    editor,
    text,
    answer,
    select,
    setStep: (step: number) => patch({ step }),
    setText: (value: string) => question && patch({ texts: { ...draft.texts, [question.id]: value } }),
    submit,
    finish,
    disabled,
    online,
  };
}
