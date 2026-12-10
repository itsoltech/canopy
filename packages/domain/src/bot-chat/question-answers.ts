import type { BotQuestionStep } from "./model.ts";

/** Present checked options in display order, followed by any answer in the owner's own words. */
export function formatBotQuestionSelection(
  options: readonly string[],
  selected: readonly number[],
  text: string,
): string {
  const labels = options.filter((_, index) => selected.includes(index));
  const custom = text.trim();

  if (custom) labels.push(custom);

  return labels.map((label) => `- ${label}`).join("\n");
}

/** Keep each answer with its question in the durable reply the bot and owner both read. */
export function formatBotQuestionAnswers(
  questions: readonly BotQuestionStep[],
  answers: readonly (string | undefined)[],
): string {
  return questions
    .map(({ question }, index) => `${index + 1}. ${question}\n${answers[index]?.trim() || "Skipped"}`)
    .join("\n\n");
}
