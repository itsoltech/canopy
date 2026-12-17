import { isDeepStrictEqual } from "node:util";
import { Invalid } from "../store/errors.ts";
import { formatBotQuestionAnswers } from "@canopy/domain/bot-chat";
import type { JsonObject, UserQuestion } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { uuidPart } from "../messengers/shared-origin.ts";
import { privateBotRun } from "../messengers/private-bot-run.ts";
import { delegationStopped } from "../store/delegation-stop.ts";
import { storedQuestions } from "../store/questions.ts";
import { isUuid } from "../store/uuid.ts";
import { storedBotQuestions } from "./ask-user.ts";
import { browserQuestion } from "./browser-handoff-receipt.ts";
import { accessibleDelegation } from "./operation-visibility.ts";
import { readBotProjectIds } from "./project-scope.ts";
import { jsonRows } from "./storage.ts";
import type { BotTurn, StoredCall } from "./types.ts";

interface Target {
  request_id: string;
  thread_id: string;
  request: JsonObject;
}

/** Only an actual delivery from a private delegation can link a card to a thread. */
function target(sql: SqlClient.SqlClient, owner: string, bot: string, source: string) {
  return Effect.gen(function* () {
    const projects = yield* readBotProjectIds(sql, owner, bot);
    const grant = accessibleDelegation(sql, owner, projects);

    const [row] = yield* sql<Target>`SELECT q.id AS request_id,q.thread_id,q.request
      FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='input'
      JOIN bot_thread_watches w ON w.call_id=${uuidPart(sql, sql`t.client_request_id`, 2)} AND w.bot_id=t.bot_id AND w.hops=t.hops AND m.sender_id=CAST(w.target_thread_id AS TEXT)
      JOIN bot_thread_question_deliveries d ON d.call_id=w.call_id
      JOIN interaction_requests q ON q.id=d.request_id AND q.turn_id=w.target_turn_id AND q.thread_id=w.target_thread_id
      JOIN threads th ON th.id=q.thread_id AND th.owner_user_id=${owner}
      JOIN turns u ON u.id=q.turn_id AND u.thread_id=th.id
      WHERE t.id=${source} AND t.bot_id=${bot} AND t.hops>0 AND t.routine_id IS NULL AND m.kind='event'
        AND t.client_request_id='thread-question:'||w.call_id||':'||q.id AND ${privateBotRun(sql, grant)}
        AND q.status='pending' AND q.id=q.question_call_id AND NOT q.question_wait AND q.expires_at IS NULL
        AND q.kind='question' AND q.tool_name='ask_user' AND NOT coalesce((${browserQuestion(sql)}),false)
        AND NOT EXISTS (SELECT 1 FROM turns later WHERE later.thread_id=q.thread_id AND later.ordinal>u.ordinal
          AND later.status IN ('queued','running'))
        AND u.status IN ('running','completed') AND u.rewind_id IS NULL AND th.rewind_pending_id IS NULL
        AND NOT ${delegationStopped(sql, sql`q.thread_id`, sql`q.turn_id`)}`.pipe(jsonRows(sql, "request"));

    return row;
  });
}

// Never infer a decision from the position of a question, translated options or prose.
function exactQuestion(args: JsonObject, request: JsonObject, allowParaphrase = false): UserQuestion | undefined {
  const questions = storedQuestions(request);
  const original = questions[0];
  const batch = storedBotQuestions(args);
  const card = batch[0];
  const labels = card?.options ?? args["options"];

  if (
    questions.length !== 1 ||
    !original ||
    original.kind !== "single_choice" ||
    batch.length > 1 ||
    card?.multiple ||
    (!allowParaphrase && (card?.question ?? args["question"]) !== original.question) ||
    !original.options?.length ||
    !Array.isArray(labels) ||
    original.options.length !== labels.length ||
    !original.options.every((option, i) => option.label === labels[i])
  )
    return;

  return original;
}

/** The callback receipt identifies the question. Display its original wording even when the
 * model paraphrased it. Never match a different set of options or merge separate questions. */
export function originalQuestion(owner: string, turn: BotTurn, args: JsonObject) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const row = yield* target(sql, owner, turn.bot_id, turn.id);
    const original = row && exactQuestion(args, row.request, true);

    if (!original) return args;
    const batch = storedBotQuestions(args);

    if (batch.length === 1) return { ...args, questions: [{ ...batch[0]!, question: original.question }] };

    return args["question"] ? { ...args, question: original.question } : args;
  });
}

export function parkThreadChoice(sql: SqlClient.SqlClient, owner: string, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    if (
      call.tool.source !== "platform" ||
      call.tool.name !== "ask_user" ||
      !turn.client_request_id.startsWith("thread-question:") ||
      turn.conversation_id ||
      turn.routine_id
    )
      return false;
    const row = yield* target(sql, owner, turn.bot_id, turn.id);

    return !!row && !!exactQuestion(call.arguments, row.request);
  });
}

/** A completion must not put a second, blocking question ahead of the parked answer.
 * Question and completion notices can use different watches on the same thread turn. */
export function pendingChoiceReport(turn: BotTurn) {
  return Effect.gen(function* () {
    const id = turn.client_request_id.slice("thread:".length);

    if (!isUuid(id) || !turn.hops || turn.routine_id || turn.conversation_id) return false;
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql`SELECT 1 FROM bot_thread_watches w
      JOIN bot_thread_watches origin ON origin.bot_id=w.bot_id AND origin.target_thread_id=w.target_thread_id
        AND origin.target_turn_id=w.target_turn_id
      JOIN bot_thread_question_deliveries d ON d.call_id=origin.call_id
      JOIN interaction_requests q ON q.id=d.request_id AND q.turn_id=w.target_turn_id AND q.thread_id=w.target_thread_id
      JOIN bot_turns src ON src.bot_id=w.bot_id AND src.client_request_id='thread-question:'||origin.call_id||':'||q.id
      JOIN bot_approvals a ON a.turn_id=src.id AND a.bot_id=w.bot_id AND a.kind='question' AND a.parked
      WHERE w.bot_id=${turn.bot_id} AND w.call_id=${id} AND w.delivered AND w.hops=${turn.hops}
        AND q.status='pending' AND src.routine_id IS NULL AND src.conversation_id IS NULL LIMIT 1`;

    return rows.length > 0;
  });
}

interface Choice {
  turn_id: string;
  id: string;
  answer: string;
  arguments: JsonObject;
  status: string;
}

/** A decision can outlive both model calls. Resolve the original question through the parked
 * card or through the approval of its gateway-generated answer. Never trust user-supplied IDs. */
export function threadChoice(turn: BotTurn) {
  return Effect.gen(function* () {
    const [prefix, id] = turn.client_request_id.split(":");

    if (prefix !== "parked" || !id || !isUuid(id) || !turn.hops || turn.routine_id || turn.conversation_id) return;
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<Choice>`SELECT a.id,a.turn_id,a.answer,c.arguments,
        CASE WHEN a.status='approved' THEN step.status ELSE a.status END AS status
      FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='input' AND m.sender_id='system' AND m.kind='event'
      JOIN bot_approvals step ON step.id=${id} AND step.parked AND step.bot_id=t.bot_id
      JOIN bot_tool_calls action ON action.id=step.id AND action.turn_id=step.turn_id
      JOIN bot_approvals a ON a.bot_id=t.bot_id AND a.kind='question' AND a.parked
        AND (a.id=step.id OR (action.tool->>'name'='answer_interaction' AND action.tool->>'source'='platform'
          AND action.call_key='choice_'||a.id AND EXISTS (SELECT 1 FROM bot_turns proposal
          WHERE proposal.id=action.turn_id AND proposal.bot_id=t.bot_id AND proposal.client_request_id='parked:'||a.id)))
      JOIN bot_tool_calls c ON c.id=a.id AND c.turn_id=a.turn_id AND c.tool->>'name'='ask_user' AND c.tool->>'source'='platform'
      JOIN bot_turns src ON src.id=a.turn_id AND src.bot_id=t.bot_id AND src.hops=t.hops AND src.routine_id IS NULL
      WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND t.client_request_id='parked:'||step.id
        AND src.client_request_id LIKE 'thread-question:%'`.pipe(jsonRows(sql, "arguments"));

    return row;
  });
}

export function choiceCall(owner: string, turn: BotTurn, card: Choice) {
  return Effect.gen(function* () {
    if (card.status !== "approved") return;
    const sql = yield* SqlClient.SqlClient;
    const row = yield* target(sql, owner, turn.bot_id, card.turn_id);

    if (!row) return;
    const question = exactQuestion(card.arguments, row.request);
    const batch = storedBotQuestions(card.arguments);

    const selected = question?.options?.find(
      ({ label }) =>
        card.answer === label || (batch.length === 1 && card.answer === formatBotQuestionAnswers(batch, [label])),
    );

    if (!question || !selected) return;

    return {
      id: "choice_" + card.id,
      name: "answer_interaction",
      arguments: {
        thread_id: row.thread_id,
        request_id: row.request_id,
        answers: [{ id: question.id, kind: "choice", labels: [selected.label] }],
      },
    };
  });
}

/** Repeat the checks under the mutation lock, including the second (approval) continuation. */
export function checkThreadChoice(owner: string, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const card = yield* threadChoice(turn);

    if (!card) return;
    const expected = yield* choiceCall(owner, turn, card);

    if (!expected || !isDeepStrictEqual(expected.arguments, call.arguments))
      return yield* Effect.fail(new Invalid("The original question or its answer is no longer available."));
  });
}

export function answerReceipt(turn: BotTurn, key: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql<{ delivery: string }>`
    SELECT CASE WHEN a.parked AND a.status='pending' THEN 'awaiting_approval'
      WHEN q.status='answered' AND q.answer_delivery='delivered' AND (s.status='delivered' OR u.status IN ('running','completed')) THEN 'delivered'
      WHEN q.status='answered' AND (q.answer_delivery='pending' OR (q.answer_delivery='delivered'
        AND (s.status IN ('pending','accepted','queued') OR u.status='queued'))) THEN 'queued'
      WHEN q.status='answered' THEN 'unconfirmed'
      ELSE 'not_sent' END AS delivery
    FROM bot_tool_calls c LEFT JOIN bot_approvals a ON a.id=c.id AND a.turn_id=c.turn_id
    LEFT JOIN interaction_requests q ON q.id=${uuidPart(sql, sql`c.arguments->>'request_id'`, 1)} AND q.response->>'botCallId'=CAST(c.id AS TEXT)
      AND CAST(q.id AS TEXT)=c.arguments->>'request_id' AND q.answered_by_bot_id=${turn.bot_id}
    LEFT JOIN turn_steers s ON s.id=q.answer_steer_id AND s.thread_id=q.thread_id
    LEFT JOIN turns u ON u.id=q.answer_turn_id AND u.thread_id=q.thread_id
    WHERE c.turn_id=${turn.id} AND c.call_key=${key} AND c.tool->>'name'='answer_interaction'`.pipe(
      Effect.map(([row]) => ({
        delivery: row?.delivery ?? "not_sent",
        instruction:
          "Report the thread answer status only. Queued or awaiting approval does not mean delivered. Delivery does not confirm the requested action. Never retry.",
      })),
    ),
  );
}
