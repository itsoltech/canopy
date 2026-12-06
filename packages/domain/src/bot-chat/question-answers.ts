import type { BotQuestionStep } from "./model.ts";

/** Keep each answer with its question in the durable reply the bot and owner both read. */
export function formatBotQuestionAnswers(
  questions: readonly BotQuestionStep[],
  answers: readonly (string | undefined)[],
): string {
  return questions
    .map(({ question }, index) => `${index + 1}. ${question}\n${answers[index]?.trim() || "Skipped"}`)
    .join("\n\n");
}
