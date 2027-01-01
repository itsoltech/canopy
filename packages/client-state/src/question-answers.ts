import { create } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, type Mention, type ui } from "@canopy/contracts";
import {
  attachmentMarker,
  composeQuotes,
  numberAttachmentMarkers,
  orderAttachments,
  type NotedQuote,
  type UserAnswer,
} from "@canopy/domain";
import { encodeAnswers, type Question } from "@canopy/domain/questions";

export class AnswerContentError extends Error {}

export interface QuestionContent {
  readonly text: string;
  readonly mentions: readonly Mention[];
  readonly quotes: readonly NotedQuote[];
  readonly attachments: readonly { id: string; name: string }[];
}

/** Keep the provider's answer shape. Number files across the final set, excluding skipped drafts. */
export function composeQuestionAnswers(
  interaction: ui.Interaction,
  questions: readonly Question[],
  answers: readonly UserAnswer[],
  content: Readonly<Record<string, QuestionContent>>,
) {
  const attachments: Pick<ui.AnswerAttachment, "attachmentId" | "questionIndex" | "start">[] = [];

  const composed = answers.map((answer) => {
    if (answer.kind !== "text" || !Object.hasOwn(content, answer.id)) return answer;
    const questionIndex = questions.findIndex((q) => q.id === answer.id);
    const draft = content[answer.id]!;
    const files = orderAttachments(draft.attachments, draft.mentions);
    const quoted = composeQuotes(draft.text, draft.mentions, draft.quotes, "markdown");

    // Uploads can be renamed, e.g. after converting an image. Use the same names as the gateway.
    const mentions = quoted.mentions.map((m) => {
      const file = m.kind === MentionKind.ATTACHMENT && files.find((f) => f.id === m.name);

      return file ? create(MentionSchema, { ...m, label: file.name }) : m;
    });

    const ids = [...attachments.map((a) => a.attachmentId), ...files.map((f) => f.id)];
    const numbered = numberAttachmentMarkers(quoted.message, mentions, ids);
    const prefix = quoted.note ? `${quoted.note}\n\n` : "";
    const shift = prefix.length - (numbered.message.length - numbered.message.trimStart().length);
    let text = prefix + numbered.message.trim();

    for (const file of files) {
      const placed = numbered.mentions.find((m) => m.kind === MentionKind.ATTACHMENT && m.name === file.id);

      if (!placed && text) text += "\n\n";
      attachments.push({ attachmentId: file.id, questionIndex, start: placed ? placed.start + shift : text.length });

      if (!placed) text += attachmentMarker(attachments.length, file.name);
    }

    if (interaction.toolName === "ask_user" && text.length > 20_000)
      throw new AnswerContentError("Shorten your answer and quotes to 20,000 characters or fewer.");

    return { ...answer, text };
  });

  if (attachments.length && !interaction.answerAttachments)
    throw new AnswerContentError("Update the gateway to attach files to answers, or remove the files and try again.");

  return { answerJson: encodeAnswers(interaction.toolName, questions, composed), attachments };
}
