import { isSshPermission } from "../../store/ssh-permission.ts";
import { ownerDesktopPermission } from "../../store/desktop-consent.ts";
import { checkThreadChoice } from "../thread-answer.ts";
import { isUuid } from "../../store/uuid.ts";
import { GatewayStore } from "../../store/store.ts";
import { parseObject } from "@canopy/domain/json";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { decodeUserAnswers, type JsonValue, type UserAnswer, type UserQuestion } from "@canopy/domain";
import { Effect, Match, Result } from "effect";
import { Invalid, NotFound } from "../../store/store.ts";
import { isJsonArray, isJsonObject } from "../json.ts";
import { canDecidePermission, requirePermissionAuthority } from "./interaction-permission.ts";
import {
  define,
  bool,
  json,
  jsonObject,
  label,
  object,
  str,
  strings,
  type PlatformTool,
  type ToolContext,
} from "./shared.ts";

function browserControl(i: ui.Interaction) {
  return i.toolName === "ask_user" && parseObject(i.requestJson)["browser_handoff"] === true;
}

export function interactionViews(interactions: readonly ui.Interaction[]) {
  return interactions.flatMap((i) => (browserControl(i) || isSshPermission(i) ? [] : [interactionView(i)]));
}

/** Pending interactions with their request parsed, and for questions the exact answer shape. */
function interactionView(i: ui.Interaction) {
  const { requestJson: _, ...rest } = jsonObject(ui.InteractionSchema, i);
  let request: JsonValue | undefined = undefined;

  try {
    request = JSON.parse(i.requestJson);
  } catch {
    /* opaque request */
  }

  return {
    ...rest,
    request,
    ...(questionsOf(i) && {
      answer_with:
        'answer_interaction answers: one entry per question id: {id, kind:"choice", labels:[exact option labels]} | {id, kind:"text", text} | {id, kind:"skipped"}',
    }),
  };
}

function questionsOf(i: ui.Interaction): readonly UserQuestion[] | undefined {
  try {
    const request: JsonValue = JSON.parse(i.requestJson);
    const questions = isJsonObject(request) ? request["questions"] : undefined;

    // SAFETY: only the array is checked, as before: ask_user stores AskUser-decoded question sets and provider
    // user-input requests use the same id/question/options fields; answerJson re-validates every answer against them.
    return isJsonArray(questions) ? (questions as readonly UserQuestion[]) : undefined;
  } catch {
    // Malformed stored questions cannot be used to validate an answer.
    return undefined;
  }
}

const answerSchema = object(
  { id: str, kind: { type: "string", enum: ["choice", "text", "skipped"] }, labels: strings, text: str },
  ["id", "kind"],
);

/** The structured answer sent to the interaction, validated against its questions. */
interface CheckedAnswers {
  json: string;
  answers: readonly UserAnswer[];
}

function answerJson(c: ToolContext, questions: readonly UserQuestion[]): CheckedAnswers {
  const answers = c.args["answers"];

  const value = JSON.stringify({
    answers: (isJsonArray(answers) ? answers.filter(isJsonObject) : []).map((a) =>
      Match.value(a["kind"]).pipe(
        Match.when("choice", () => ({ id: a["id"], kind: "choice", labels: a["labels"] ?? [] })),
        Match.when("text", () => ({ id: a["id"], kind: "text", text: a["text"] ?? "" })),
        Match.orElse(() => ({ id: a["id"], kind: "skipped" })),
      ),
    ),
  });

  const decoded = decodeUserAnswers(value, questions);

  if (Result.isFailure(decoded)) {
    const expected = questions
      .map(
        (q) =>
          `${q.id} (${q.kind}${q.options?.length ? `: ${q.options.map((o) => JSON.stringify(o.label)).join(", ")}` : ""})`,
      )
      .join("; ");

    throw new Invalid(`answers rejected: ${decoded.failure}. Expected one entry per question: ${expected}`);
  }

  return { json: value, answers: decoded.success };
}

async function pendingInteraction(c: ToolContext) {
  const thread = c.string("thread_id");
  const request = c.string("request_id");
  // A local card only needs its pending row, even in a thread with a long transcript.
  const local = isUuid(thread) && isUuid(request) && c.host.redirect("thread", thread) === thread;

  const interactions = local
    ? await c.host.actions.run(
        GatewayStore.use((store) =>
          Effect.gen(function* () {
            const row = yield* store.thread(thread, false, true);

            if (row.owner_user_id !== c.host.userId) return yield* Effect.fail(new NotFound("thread not found"));

            return yield* store.pendingInteractions(thread, [request]);
          }),
        ),
      )
    : (await c.host.linkedAgents.snapshot(thread, "bot-thread")).interactions;

  const interaction = interactions.find((i) => i.requestId === request);

  if (!interaction || interaction.status !== "pending")
    throw new NotFound("pending interaction not found in this thread; read_thread lists the pending ones");

  if (browserControl(interaction))
    throw new Invalid("Only the owner can return browser control or dismiss this request.");

  if (isSshPermission(interaction))
    throw new Invalid("Only the owner can decide this SSH request. Wait for their decision in Canopy.");

  if (ownerDesktopPermission(interaction.toolName))
    throw new Invalid("Only the owner can decide this Desktop request. Wait for their decision in Canopy.");

  return interaction;
}

export const answerInteraction: PlatformTool = {
  ...define(
    "answer_interaction",
    'Threads: answer a pending question or permission request from read_thread (its request_id). Questions: answers has one entry per question id — {id, kind:"choice", labels:[exact option labels]}, {id, kind:"text", text} or {id, kind:"skipped"}; or cancelled=true to dismiss. Permissions: set allow=true to allow once or allow=false to deny once, with an optional message. You can decide directly when you started the requesting turn, except for ssh_shell and background or administrator access to Desktop. Let the owner decide those requests in Canopy. Session-wide permission (allow_for_session=true), dismissal and other answers require owner approval.',
    object(
      {
        thread_id: str,
        request_id: str,
        answers: { type: "array", items: answerSchema, maxItems: 4 },
        allow: bool,
        allow_for_session: bool,
        message: str,
        cancelled: bool,
      },
      ["thread_id", "request_id"],
    ),
    (args) => `Answering a request in ${label(args["thread_name"], "a thread")}`,
    (c) =>
      c.action(async () => {
        await c.host.authorizeThreadCall(c.turn, c.call);
        await c.host.actions.run(checkThreadChoice(c.host.userId, c.turn, c.call));
        const interaction = await pendingInteraction(c);
        await requirePermissionAuthority(c, interaction);
        const questions = questionsOf(interaction);
        const cancelled = c.args["cancelled"] === true;

        return json(
          ui.InteractionSchema,
          await c.host.answerInteraction(
            create(ui.AnswerInteractionRequestSchema, {
              requestId: interaction.requestId,
              allow: c.args["allow"] === true,
              allowForSession: c.args["allow_for_session"] === true,
              message: c.optional("message"),
              answerJson: questions && !cancelled ? answerJson(c, questions).json : "",
              cancelled,
            }),
            { id: c.turn.bot_id, callId: c.call.id },
          ),
        );
      }),
    "approval",
  ),
  async prepare(c) {
    const interaction = await pendingInteraction(c);

    if (!c.call.has_approval && (await canDecidePermission(c, interaction, "prepare"))) return { approvalExempt: true };

    const thread = await c.host.linkedAgents.thread(c.string("thread_id"), "bot-thread");
    const questions = questionsOf(interaction);
    const head = `Needs approval · Answering in “${label(thread.title, "a thread")}”`;

    if (c.args["cancelled"] === true)
      return { prompt: `${head}\nDismiss the ${questions ? "questions" : "request"} without answering` };

    if (questions) {
      const { answers } = answerJson(c, questions);

      return {
        prompt: [
          head,
          ...questions.map((q) => {
            const a = answers.find((x) => x.id === q.id)!;

            const answer = Match.value(a).pipe(
              Match.when({ kind: "choice" }, (choice) => choice.labels.join(", ")),
              Match.when({ kind: "text" }, (text) => text.text),
              Match.orElse(() => "Skipped"),
            );

            return `${q.question}\nAnswer: ${answer}`;
          }),
        ].join("\n\n"),
      };
    }

    const decision =
      c.args["allow"] === true ? (c.args["allow_for_session"] === true ? "Allow for this session" : "Allow") : "Deny";

    return {
      prompt: [
        head,
        `Request: ${label(interaction.toolName, "permission request")}`,
        `Decision: ${decision}`,
        ...(c.optional("message") ? [`Message: ${c.optional("message")}`] : []),
      ].join("\n"),
    };
  },
};
