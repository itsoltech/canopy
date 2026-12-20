import type { ChatRow } from "@canopy/domain/bot-chat";

/** Separate an answer only while both ends of a gateway-confirmed pair are in this conversation. */
export function answeredQuestions(rows: readonly ChatRow[], botId: string | undefined) {
  const prompts = new Map<string, string>();
  const questions = new Set<string>();
  const replies = new Map<string, { questionId: string; text: string }>();

  if (botId) {
    for (const row of rows) {
      if (row.kind === "question") {
        const { answer, askedBy, parked, expired } = row.question;

        if (askedBy === botId && parked && !expired && !answer?.skipped && answer?.text)
          prompts.set(row.id, answer.text);
      } else if (row.kind === "event" && row.event.actorId === "system" && row.event.answeredQuestionId) {
        const questionId = row.event.answeredQuestionId;
        const text = prompts.get(questionId);

        if (!text || questions.has(questionId)) continue;
        questions.add(questionId);
        replies.set(row.id, { questionId, text });
      }
    }
  }

  return { questions, replies };
}
