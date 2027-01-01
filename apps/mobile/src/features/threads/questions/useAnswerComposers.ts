import { useEffect, useReducer, useState } from "react";
import type { QuestionContent } from "@canopy/client-state/question-answers";
import type { UserAnswer } from "@canopy/domain";
import { attachmentBlocker, removeFiles, type DraftFile } from "../../attachments/useAttachmentDraft";
import { emptyValue, type MessageValue } from "../../composer/message-value";
import { outgoingMessage } from "../../composer/useMessageDraft";
import { useUpdateBlocker } from "../../updates/useUpdateBlocker";

interface Editor {
  value: { current: MessageValue };
  files: { current: DraftFile[] };
}

type Editors = Map<string, Editor>;

function release(editors: Editors) {
  for (const { files } of editors.values()) files.current = removeFiles(files.current);
}

function contentFor(editors: Editors, answers: readonly UserAnswer[]) {
  const entries = new Map<string, QuestionContent>();

  for (const answer of answers) {
    if (answer.kind !== "text") continue;
    const editor = editors.get(answer.id);

    if (!editor) continue;
    const files = editor.files.current;
    const { text, mentions, quotes } = outgoingMessage(editor.value.current, files);
    entries.set(answer.id, {
      text,
      mentions,
      quotes,
      attachments: files.flatMap((f) => (f.attachment ? [f.attachment] : [])),
    });
  }

  return Object.fromEntries(entries);
}

/** Keep the same refs for uploads, picks and edits while the sheet is closed or showing a different step. */
export function useAnswerComposers(pending: string, requestId: string, questionId?: string) {
  const [requests] = useState(() => new Map<string, Editors>());
  const [, onChange] = useReducer((version: number) => version + 1, 0);
  useEffect(() => {
    const ids = new Set(pending.split(","));

    for (const [id, editors] of requests) {
      if (ids.has(id)) continue;
      release(editors);
      requests.delete(id);
    }
  }, [requests, pending]);
  useEffect(
    () => () => {
      for (const editors of requests.values()) release(editors);
    },
    [requests],
  );

  useUpdateBlocker(() => {
    for (const editors of requests.values()) {
      for (const editor of editors.values()) {
        if (editor.value.current.text || editor.files.current.length) return true;
      }
    }

    return false;
  });

  const editors = requests.get(requestId) ?? new Map<string, Editor>();

  const editor = questionId
    ? (editors.get(questionId) ?? { value: { current: emptyValue }, files: { current: [] } })
    : undefined;

  if (editor && questionId) {
    editors.set(questionId, editor);
    requests.set(requestId, editors);
  }

  return {
    editor: editor && { ...editor, onChange },
    blocked: editor && attachmentBlocker(editor.files.current),
    content: (answers: readonly UserAnswer[]) => contentFor(editors, answers),
  };
}
