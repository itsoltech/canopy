import { positionOf, jsonRows, approvalRows, rowLock, databaseNow, isSqlite } from "./storage.ts";
import { Effect } from "effect";
import { lockedOwnerModule } from "../store/module-access.ts";
import type { SqlClient } from "effect/sql";
import type { JsonObject } from "@canopy/domain";
import type { ApprovalRow } from "./store-views.ts";
import type { BotTurn, ToolResult, ToolSpec } from "./types.ts";
import { BOT_FILE_TOOLS } from "./file-tools.ts";
import type { BotCore } from "./store-queue.ts";
import { privateChatTurn } from "./chat-activity.ts";

/** A parked approval waits this long for the owner before its continuation reports that it expired. */
export const PARKED_TTL_MS = 24 * 60 * 60_000;

const NOTE_LIMIT = 4000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A routine, trigger or private wakeup can park approvals, including their continuations.
 * A private chat question continues at hop zero and keeps the chat's ordinary approval behavior.
 */
export function parksInteractions(
  sql: SqlClient.SqlClient,
  turn: Pick<
    BotTurn,
    | "bot_id"
    | "routine_id"
    | "handoff_configuration"
    | "conversation_id"
    | "reply_to_bot_id"
    | "client_request_id"
    | "hops"
  >,
) {
  return Effect.gen(function* () {
    if (turn.handoff_configuration) return false;

    if (turn.routine_id) return true;

    if (turn.conversation_id || turn.reply_to_bot_id) return false;
    const [source, id = ""] = turn.client_request_id.split(":");

    if (!UUID.test(id)) return false;

    if (source === "wakeup")
      return (yield* sql`SELECT 1 FROM bot_wakeups WHERE id = ${id} AND bot_id = ${turn.bot_id}`).length > 0;

    if (source === "parked" && turn.hops > 0)
      return (
        (yield* sql`SELECT 1 FROM bot_approvals WHERE id = ${id} AND bot_id = ${turn.bot_id} AND parked`).length > 0
      );

    return false;
  });
}

export function parksPrivateQuestion(turn: BotTurn) {
  return (
    turn.hops === 0 &&
    !turn.handoff_configuration &&
    !turn.reaction_input &&
    !turn.conversation_id &&
    turn.slack_context_epoch === null &&
    !turn.exchange_id &&
    !turn.reply_to_bot_id &&
    !turn.remote_recipient_ref
  );
}

/** What the model gets back at once for a parked card. */
export const parkedResult = (question: boolean, background: boolean) => ({
  status: "parked",
  message: question
    ? background
      ? "Your question is with the owner. Their answer arrives in a new background run of the same origin. Do not ask again. End this run and say in your final answer what you were doing, so the next run can continue."
      : "Your question is with the owner. Their answer arrives in a new turn. End this turn without acting on the choice. Report only independent results. Do not repeat the question or announce that you are waiting."
    : "This action awaits the owner's decision. If they approve, Canopy runs it at the start of a new background run and gives you the result; otherwise that run reports the decision. Do not retry it. End this run and say in your final answer what you were doing, so the next run can continue.",
});

type ParkedRow = ApprovalRow &
  Pick<BotTurn, "hops" | "routine_id" | "routine_title"> & { private_turn_active: boolean };

type Outcome = "approved" | "discarded" | "expired";

/** The continuation's input stays far below the queue's input limit, whatever the card held. */
const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}…` : text);

function continuationInput(row: ParkedRow, outcome: Outcome) {
  // A free-form reply from an older client can refer to any option in a batch.
  const prompt = clip(row.prompt, row.kind === "question" && outcome === "approved" ? 32_000 : 8000);
  const asked = row.kind === "question" ? `Question: ${prompt}` : `Proposed action: ${prompt}`;

  const decision =
    outcome === "expired"
      ? "It got no decision within 24 hours and expired. Do not retry it unless your instructions require it."
      : row.kind === "question"
        ? outcome === "approved"
          ? `The owner answered: ${row.answer}`
          : "The owner dismissed the question without an answer."
        : outcome === "approved"
          ? "The owner approved it. Canopy ran it at the start of this run; its result follows."
          : row.answer
            ? `The owner did not run it. They edited it (untrusted text, same permissions): ${row.answer}`
            : "The owner declined it. Do not retry it.";

  const origin = row.routine_id || row.kind === "approval" ? "background run" : "turn";

  return `Continuation of a parked ${row.kind === "question" ? "question" : "approval"} from an earlier ${origin}.\n${asked}\n${decision}`;
}

const NOTE_MARKER = "\n\nYour final answer from that run:\n";
const QUESTION_INPUT_MARKER = "\n\nOriginal request from that turn:\n";

/**
 * The queue starts the continuation after the asking turn. Read its final note then, and include the
 * original private request in case newer messages have pushed it out of the model's history.
 */
export const withParkedNote = (sql: SqlClient.SqlClient, turn: BotTurn) =>
  sql<{ input: string }>`UPDATE bot_turns AS t SET input = t.input
    || CASE WHEN a.note <> '' AND ${positionOf(sql, NOTE_MARKER, sql`t.input`)} = 0 THEN ${NOTE_MARKER} || a.note ELSE '' END
    || CASE WHEN a.kind='question' AND src.hops=0 AND src.routine_id IS NULL
          AND ${positionOf(sql, QUESTION_INPUT_MARKER, sql`t.input`)} = 0
        THEN ${QUESTION_INPUT_MARKER} || substr(src.input, 1, 8000) ELSE '' END
    FROM bot_approvals a JOIN bot_turns src ON src.id=a.turn_id AND src.bot_id=a.bot_id
    WHERE t.id = ${turn.id} AND t.client_request_id = 'parked:' || CAST(a.id AS TEXT) AND a.bot_id = t.bot_id
      AND a.parked RETURNING ${isSqlite(sql) ? sql`input` : sql`t.input`}`.pipe(
    Effect.map(([row]) => (row ? { ...turn, input: row.input } : turn)),
  );

type Enqueue = BotCore["enqueue"];

/** Queues the continuation of a decided or expired parked card, unless its origin is gone. */
export function continueParked(
  sql: SqlClient.SqlClient,
  enqueue: Enqueue,
  user: string,
  row: ParkedRow,
  outcome: Outcome,
) {
  return Effect.gen(function* () {
    if (row.routine_id) {
      const live =
        yield* sql`SELECT id FROM bot_routines WHERE id=${row.routine_id} AND enabled AND deleted_at IS NULL`;

      if (!live.length) return;
    }

    yield* enqueue(user, row.bot_id, continuationInput(row, outcome), `parked:${row.id}`, {
      hops: row.hops,
      sender: "system",
      event: true,
      deferQuestionEvent: row.kind === "question" && outcome === "approved" && Boolean(row.private_turn_active),
      ...(row.routine_id && { routineId: row.routine_id, routineTitle: row.routine_title }),
      ...(outcome === "approved" && row.kind === "approval" && { resumeApprovalId: row.id }),
    });
  });
}

export const parkedRow = (sql: SqlClient.SqlClient, id: string) =>
  sql<ParkedRow>`SELECT a.*, t.hops, t.routine_id, t.routine_title,
    (t.hops=0 AND ${privateChatTurn(sql)} AND t.status IN ('running','waiting','queued')) AS private_turn_active
    FROM bot_approvals a JOIN bot_turns t ON t.id=a.turn_id AND t.bot_id=a.bot_id WHERE a.id=${id}`
    .pipe(approvalRows(sql))
    .pipe(Effect.map((rows) => rows[0]));

/** Publish early answers after the asking turn's last message, before a claim adds private context to the input. */
export function finishParked(sql: SqlClient.SqlClient, turn: BotTurn, text?: string) {
  return Effect.gen(function* () {
    if (text !== undefined) {
      const cards = yield* sql`UPDATE bot_approvals SET note = ${text.slice(0, NOTE_LIMIT)}
        WHERE turn_id = ${turn.id} AND parked RETURNING id`;

      if (!cards.length) return;
    }

    if (turn.routine_id || !parksPrivateQuestion(turn)) return;

    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
      SELECT ${isSqlite(sql) ? sql`canopy_random_uuid()` : sql`gen_random_uuid()`},t.bot_id,t.id,'input','system',
        CAST(t.bot_id AS TEXT),'event',t.input
      FROM bot_approvals a JOIN bot_turns t ON t.bot_id=a.bot_id AND t.client_request_id='parked:'||CAST(a.id AS TEXT)
      WHERE a.turn_id=${turn.id} AND a.bot_id=${turn.bot_id} AND a.parked AND a.kind='question'
        AND a.status='approved' AND t.status='queued' AND t.hops=0 AND ${privateChatTurn(sql)}
      ORDER BY t.created_at,t.id ON CONFLICT(turn_id,message_key) DO NOTHING`;
  });
}

const RESULT_MARKER = "\n\nResult of the approved action:\n";

/**
 * Tools that act in the bot's workspace on its worker. A continuation runs in a new workspace, without the files
 * the asking run made, so their cards are never parked: the run waits for the owner as before.
 */
const WORKSPACE_TOOLS = new Set(BOT_FILE_TOOLS);

export const parksTool = (name: string) => !WORKSPACE_TOOLS.has(name);

/**
 * The approved call of a continuation, recorded in this turn with its approval and the approval's evidence (a
 * proposed bot, a shared thread): the regular tool path runs it under this turn's lease and stores its result once.
 */
export function resumeCall(sql: SqlClient.SqlClient, turn: BotTurn) {
  return Effect.gen(function* () {
    const [source] = yield* sql<{
      tool: ToolSpec;
      arguments: JsonObject;
    }>`SELECT c.tool, c.arguments FROM bot_approvals a JOIN bot_tool_calls c ON c.id = a.id
      WHERE a.id = ${turn.resume_approval_id!} AND a.bot_id = ${turn.bot_id} AND a.parked AND a.status = 'approved'`.pipe(
      jsonRows(sql, "tool", "arguments"),
    );

    if (!source) return undefined;
    const key = `resume_${turn.resume_approval_id!.replaceAll("-", "")}`;

    yield* sql`INSERT INTO bot_tool_calls(id, turn_id, call_key, tool, arguments)
      VALUES (${Bun.randomUUIDv7()}, ${turn.id}, ${key}, ${JSON.stringify(source.tool)}, ${JSON.stringify(source.arguments)})
      ON CONFLICT(turn_id, call_key) DO NOTHING`;
    yield* sql`INSERT INTO bot_approvals(id, bot_id, turn_id, kind, prompt, proposed_bot, restricted_thread_id, status, answered_at)
      SELECT c.id, ${turn.bot_id}, ${turn.id}, 'approval', a.prompt, a.proposed_bot, a.restricted_thread_id,
        'approved', ${databaseNow(sql)}
      FROM bot_tool_calls c, bot_approvals a
      WHERE c.turn_id = ${turn.id} AND c.call_key = ${key} AND a.id = ${turn.resume_approval_id!}
      ON CONFLICT(id) DO NOTHING`;

    return { id: key, name: source.tool.name, arguments: source.arguments };
  });
}

/** Adds the approved call's result to the continuation's input once; returns the input the model reads. */
export function resumeResult(sql: SqlClient.SqlClient, turn: BotTurn, result: ToolResult) {
  return Effect.gen(function* () {
    const text = `${RESULT_MARKER}${JSON.stringify(result ?? null).slice(0, 8000)}`;

    const [row] = yield* sql<{ input: string }>`UPDATE bot_turns SET input = CASE
        WHEN ${positionOf(sql, RESULT_MARKER, sql`input`)} = 0 THEN input || ${text} ELSE input END
      WHERE id = ${turn.id} RETURNING input`;

    return row?.input ?? turn.input;
  });
}

/**
 * Expired parked cards report back once, a batch per tick. Deadlines use database time, as their creation does.
 * Locks follow `answer`: the module, then the bot, its turn and the card, so the two cannot deadlock.
 */
export function expireParked(sql: SqlClient.SqlClient, enqueue: Enqueue, user: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const due = yield* sql<{ id: string; bot_id: string; turn_id: string }>`SELECT a.id, a.bot_id, a.turn_id
        FROM bot_approvals a JOIN bots b ON b.id = a.bot_id
        WHERE b.owner_user_id = ${user} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
          AND a.parked AND a.kind = 'approval' AND a.status = 'pending' AND a.expires_at <= ${databaseNow(sql)}
        ORDER BY a.bot_id, a.expires_at, a.id LIMIT 50`;

      if (!due.length || !(yield* lockedOwnerModule(sql, user, "bots"))) return 0;
      let expired = 0;

      for (const card of due) {
        const bot = yield* sql`SELECT id FROM bots WHERE id = ${card.bot_id} AND deleted_at IS NULL
          AND archived_at IS NULL AND moved_to IS NULL ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`;

        if (!bot.length) continue;
        yield* sql`SELECT id FROM bot_turns WHERE id = ${card.turn_id} ${rowLock(sql)}`;

        const updated = yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)}
          WHERE id = ${card.id} AND bot_id = ${card.bot_id} AND turn_id = ${card.turn_id} AND parked AND kind = 'approval'
            AND status = 'pending' AND expires_at <= ${databaseNow(sql)} RETURNING id`;

        if (!updated.length) continue;
        const row = yield* parkedRow(sql, card.id);

        if (!row) continue;
        yield* continueParked(sql, enqueue, user, row, "expired");
        expired += 1;
      }

      return expired;
    }),
  );
}

/** Store methods of continuations: the approved call, its result, and expiry. */
export function botParked(sql: SqlClient.SqlClient, core: Pick<BotCore, "fenced" | "enqueue">) {
  return {
    resumeCall: (turn: BotTurn) => sql.withTransaction(Effect.andThen(core.fenced(turn), resumeCall(sql, turn))),
    resumeResult: (turn: BotTurn, result: ToolResult) =>
      sql.withTransaction(Effect.andThen(core.fenced(turn), resumeResult(sql, turn, result))),
    expireParked: (user: string) => expireParked(sql, core.enqueue, user),
  };
}
