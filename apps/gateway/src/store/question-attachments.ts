import { create } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, type ui } from "@canopy/contracts";
import {
  attachmentMarker,
  attachmentPath,
  attachmentsNote,
  questionAnswerInput,
  type UserQuestion,
  type AttachmentLimits,
} from "@canopy/domain";
import { isJsonObject, isString, listOf, objectsOf, parseObject, str } from "@canopy/domain/json";
import { parseQuestions } from "@canopy/domain/questions";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { bindTurnAttachments, messageUploads, storedAttachment, type StoredAttachment } from "./attachments.ts";
import { attachmentSizeProblem } from "./attachment-limits.ts";
import { Invalid } from "./errors.ts";
import type { InteractionAnswerer } from "./interactions-store.ts";
import type { InteractionRow } from "./rows.ts";
import { mentionsToJson } from "./mentions.ts";
import { isSqlite } from "./storage-sql.ts";

export interface StoredAnswerAttachment extends StoredAttachment {
  readonly answerKey: string;
  readonly start: number;
}

/** Resolve the same keys as encodeAnswers. Never infer the target from a marker inside a quote or option. */
function answerTargets(row: InteractionRow, answerJson: string) {
  const questions = parseQuestions(JSON.stringify(row.request));
  const values = parseObject(answerJson);
  const answers = objectsOf(values["answers"]);
  const keys = questions.map((q) => (row.tool_name === "AskUserQuestion" ? q.question : q.id));

  return questions.map((question, index) => {
    const key = keys[index]!;

    if (question.secret || keys.indexOf(key) !== keys.lastIndexOf(key)) return undefined;

    if (row.question_call_id) {
      const answer = answers.find((a) => a["id"] === key && a["kind"] === "text");

      return answer && { key, text: str(answer["text"]) };
    }

    const value = values[key];

    if (row.tool_name === "AskUserQuestion") return { key, text: str(value) };
    const labels = isJsonObject(value) ? listOf(value["answers"]) : [];

    return labels.length === 1 ? { key, text: str(labels[0]) } : undefined;
  });
}

/** Claim only the owner's unbound uploads, under the same lock as the pending decision. */
export function bindQuestionFiles(
  sql: SqlClient.SqlClient,
  row: InteractionRow,
  by: InteractionAnswerer,
  answer: ui.AnswerInteractionRequest,
  limits?: AttachmentLimits,
) {
  return Effect.gen(function* () {
    const ids = answer.attachments.map((file) => file.attachmentId);

    if (!ids.length) return undefined;

    if (
      !limits ||
      !("userId" in by) ||
      !by.ownerDecision ||
      by.bot ||
      answer.botThreadAccess ||
      row.kind !== "question" ||
      by.browserReturn ||
      !row.turn_id ||
      answer.cancelled ||
      !answer.answerJson
    )
      return yield* Effect.fail(new Invalid("Files can only accompany an answer from the owner."));

    if (ids.length > limits.maxFiles)
      return yield* Effect.fail(new Invalid(`Attach up to ${limits.maxFiles} files across all answers.`));

    const [target] = yield* sql<{ root: string | null; os: string; supported: boolean; restricted: boolean }>`
      SELECT w.capabilities->>'attachmentsRoot' AS root, w.os,
        w.capabilities->>'questionAttachments'=${isSqlite(sql) ? 1 : "true"} AS supported,
        t.settings->>'browserOnly'=${isSqlite(sql) ? 1 : "true"} AS restricted
      FROM threads t JOIN workers w ON t.worker_id=w.id
      WHERE t.id=${row.thread_id} AND t.owner_user_id=${by.userId} AND t.deleted_at IS NULL
        AND t.transfer_pending_id IS NULL AND t.rewind_pending_id IS NULL`;

    if (!target || target.restricted)
      return yield* Effect.fail(
        new Invalid("This thread cannot accept files right now. Remove the files or try again later."),
      );

    if (!target.root || (!target.supported && row.question_wait !== false))
      return yield* Effect.fail(new Invalid("Update the worker to attach files, or remove the files and try again."));

    const uploads = yield* messageUploads(sql, by.userId, ids);
    const problem = attachmentSizeProblem(uploads, limits);

    if (problem) return yield* Effect.fail(new Invalid(problem));
    const answers = answerTargets(row, answer.answerJson);
    const files: StoredAnswerAttachment[] = [];

    for (const [i, file] of uploads.entries()) {
      const { questionIndex, start } = answer.attachments[i]!;
      const destination = answers[questionIndex];

      if (!destination?.text.startsWith(attachmentMarker(i + 1, file.name), start))
        return yield* Effect.fail(new Invalid("A file does not match your answer. Remove it and attach it again."));

      const path = attachmentPath(target.root, target.os, row.thread_id, file.id, file.name);
      files.push({ ...storedAttachment(file, path), answerKey: destination.key, start });
    }

    yield* bindTurnAttachments(sql, by.userId, row.thread_id, row.turn_id, files);

    return files;
  });
}

/** Give the harness the file paths alongside the first placed file, keeping native keys and choices intact. */
export function nativeAnswerWithFiles(answerJson: string, files: readonly StoredAnswerAttachment[]) {
  const values = parseObject(answerJson);
  const note = attachmentsNote(files, true);
  const key = files[0]!.answerKey;
  const value = values[key];

  if (isString(value)) return JSON.stringify({ ...values, [key]: `${value}\n\n${note}` });

  if (isJsonObject(value)) {
    const [text] = listOf(value["answers"]);

    return JSON.stringify({ ...values, [key]: { ...value, answers: [`${text}\n\n${note}`] } });
  }

  return answerJson;
}

/** Preserve the badge in the readable answer and the media position in the full worker input. */
export function questionDeliveryInput(row: InteractionRow, questions: readonly UserQuestion[]) {
  const { offsets, ...input } = questionAnswerInput(row.id, row.status, row.response, questions);
  const files = row.response?.attachments;

  if (!files?.length) return input;
  const note = `${input.note}\n${attachmentsNote(files, true)}`;

  const mentions = files.map((file, i) => {
    const start = offsets.get(file.answerKey)! + file.start;
    const end = start + attachmentMarker(i + 1, file.name).length;

    return create(MentionSchema, { kind: MentionKind.ATTACHMENT, start, end, name: file.id, label: file.name });
  });

  const shift = note.length + 2;
  const delivered = mentions.map((m) => create(MentionSchema, { ...m, start: m.start + shift, end: m.end + shift }));

  return {
    message: input.message,
    note,
    text: `${note}\n\n${input.message}`,
    attachments: files,
    mentions: mentionsToJson(mentions),
    delivered: mentionsToJson(delivered),
  };
}
