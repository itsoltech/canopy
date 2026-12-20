import type { ChatRow } from "./layout.ts";
import type { BotTimelineRow } from "./event-groups.ts";
import type { ChatEventView, ChatMessageView } from "./model.ts";

/** The pending send or streaming reply already appeared. Its saved bubble should stay at full contrast. */
export function replacesChatTail(row: BotTimelineRow, previous: BotTimelineRow): boolean {
  return (
    row.kind === "message" &&
    previous.kind === "message" &&
    row.message.senderId === previous.message.senderId &&
    !row.message.delivery &&
    !row.id.startsWith("stream:") &&
    ((previous.message.delivery === "sending" && row.message.text === previous.message.text) ||
      previous.id.startsWith("stream:"))
  );
}

/** Within a run, the last saved message in each minute carries the visible time. */
export function repeatsTime(message: ChatMessageView, next: BotTimelineRow | undefined): boolean {
  if (!message.at || next?.kind !== "message" || next.first || next.message.delivery || !next.message.at) return false;

  return Math.floor(message.at.getTime() / 60_000) === Math.floor(next.message.at.getTime() / 60_000);
}

// Private follow-ups arrive as ordinary system reminders. Only unwrap the exact gateway envelope
// (bots/parked.ts). Keep the original event visible if free text makes the boundary ambiguous.
const questionPrefix = "Continuation of a parked question from an earlier turn.\nQuestion: ";

export function privateQuestionReply(event: ChatEventView) {
  if (event.actorId !== "system" || event.kind !== "routine_created" || !event.detail?.startsWith(questionPrefix))
    return;

  const [prompt, answer, extra] = event.detail.slice(questionPrefix.length).split("\nThe owner answered: ", 3);

  if (prompt && answer && extra === undefined) return { prompt, answer };

  return undefined;
}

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
