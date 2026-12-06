import type { JsonObject } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import { Invalid } from "../store/errors.ts";
import type { ToolSpec } from "./types.ts";

const text = (limit: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(limit));
const options = Schema.optionalKey(Schema.Array(text(200)).check(Schema.isMaxLength(6)));

const questions = Schema.Array(
  Schema.Struct({
    question: text(2000),
    options,
    multiple: Schema.optionalKey(Schema.Boolean),
  }),
).check(Schema.isBetweenLength(1, 4));

const input = Schema.Struct({
  question: Schema.optionalKey(text(32_000)),
  options: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(6))),
  questions: Schema.optionalKey(questions),
});

const strict = { onExcessProperty: "error" } as const;
const decode = Schema.decodeUnknownOption(input, strict);
const decodeBatch = Schema.decodeUnknownOption(questions, strict);

export const askUserTool: ToolSpec = {
  source: "platform",
  name: "ask_user",
  description:
    "Ask the owner 1–4 related questions in one card using questions. Each question can offer up to 6 short options. Set multiple: true on a question when several options can apply. The owner can select those options and add their own text. By default they pick one option or write an answer. For a single-choice or open question you can also use top-level question and optional options. Wait for the owner's decision before acting.",
  parameters: Schema.decodeUnknownSync(Schema.JsonObject)(Schema.toJsonSchemaDocument(input, strict).schema),
};

function questionView(q: (typeof questions.Type)[number]) {
  return {
    question: q.question.trim(),
    options: (q.options ?? []).map((label) => label.trim()),
    multiple: q.multiple ?? false,
  };
}

/** A pre-batch call could contain ignored extra arguments. Its persisted question remains authoritative. */
export function storedBotQuestions(args: JsonObject | undefined) {
  if (!args || args["question"] !== undefined || args["questions"] === undefined) return [];
  const batch = decodeBatch(args["questions"]);

  return Option.isSome(batch) ? batch.value.map(questionView) : [];
}

export function botQuestionPrompt(args: JsonObject) {
  const request = Option.getOrUndefined(decode(args));

  if (!request)
    return Effect.fail(
      new Invalid(
        "Use 1–4 questions of up to 2000 characters each, with up to 6 nonblank option labels of at most 200 characters.",
      ),
    );

  if (!request.questions && request.question) return Effect.succeed(request.question.trim());

  if (!request.questions || request.question !== undefined || request.options !== undefined)
    return Effect.fail(new Invalid("Use question with optional options, or questions with one entry per question."));

  const batch = request.questions.map(questionView);

  if (batch.some((q) => q.multiple && !q.options.length))
    return Effect.fail(new Invalid("Use at least one option for a multiple-choice question."));

  if (batch.some((q) => new Set(q.options).size !== q.options.length))
    return Effect.fail(new Invalid("Option labels within a question must be distinct."));

  return Effect.succeed(
    batch
      .map((q, i) =>
        [
          `${i + 1}. ${q.question}`,
          ...(q.multiple ? ["Select all that apply."] : []),
          ...q.options.map((label) => `- ${label}`),
        ].join("\n"),
      )
      .join("\n\n"),
  );
}
