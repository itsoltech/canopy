import { isDeepStrictEqual } from "node:util";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { desktopConsentContext } from "../store/desktop-consent.ts";
import { botDesktopOrigin } from "./desktop-origin.ts";
import { Invalid } from "../store/errors.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { forwardingIds } from "./forwarding.ts";
import type { BotTurn, StoredCall } from "./types.ts";

export const desktopAccessNotice =
  "The agent can see and control apps on this computer, including signed-in windows. Some actions may still need your permission.";

export function desktopTask(call: StoredCall) {
  return (
    call.tool.source === "platform" &&
    call.tool.name === "start_thread" &&
    call.arguments["required_agent_tool"] === "desktop"
  );
}

const desktopLabel = "using the desktop on ";

export function desktopComputer(option: bots.BotApprovalRule) {
  return option.label.slice(desktopLabel.length);
}

export function desktopRevision(sql: SqlClient.SqlClient, owner: string, worker: string) {
  // A linked worker has a qualified id. Its gateway checks the local tool grant at use time.
  if (splitId(worker).node) return Effect.succeed("linked");

  return desktopConsentContext(owner, worker, false).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.map((context) => context.revision),
  );
}

// A private owner may have selected the computer on a question card. Verify both
// the system continuation and the original owner message. A choice is not consent.
function desktopRequest(sql: SqlClient.SqlClient) {
  return sql`((${ownerBotInput(sql)}) OR (
    t.hops=0 AND t.routine_id IS NULL AND t.conversation_id IS NULL AND t.slack_context_epoch IS NULL
    AND t.reply_to_bot_id IS NULL AND t.remote_recipient_ref IS NULL AND t.exchange_id IS NULL
    AND t.handoff_configuration IS NULL AND t.resume_approval_id IS NULL AND NOT t.reaction_input
    AND m.bot_id=t.bot_id AND m.message_key='input' AND m.sender_id='system' AND m.kind='event'
    AND m.recipient_id=CAST(t.bot_id AS TEXT) AND m.exchange_id IS NULL AND EXISTS (
      SELECT 1 FROM bot_approvals a JOIN bot_tool_calls q ON q.id=a.id AND q.turn_id=a.turn_id
      WHERE a.bot_id=t.bot_id AND t.client_request_id='parked:'||CAST(a.id AS TEXT)
        AND a.kind='question' AND a.parked AND a.status='approved' AND a.answered_at IS NOT NULL AND trim(a.answer)<>''
        AND q.tool->>'source'='platform' AND q.tool->>'name'='ask_user'
        AND EXISTS (SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
          WHERE t.id=a.turn_id AND t.bot_id=a.bot_id AND ${ownerBotInput(sql)})
    )))`;
}

/** Only a verified private question can carry the owner's computer request forward. */
export function desktopChoice(turn: BotTurn) {
  return SqlClient.SqlClient.use((sql) =>
    sql`SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
      WHERE t.bot_id=${turn.bot_id} AND t.id=${turn.id} AND ${desktopRequest(sql)}`.pipe(
      Effect.map((rows) => rows.length > 0),
    ),
  );
}

export function desktopOption(sql: SqlClient.SqlClient, owner: string, botId: string, call: StoredCall) {
  return Effect.gen(function* () {
    const worker = call.arguments["worker_id"];
    const computer = call.arguments["desktop_computer"];

    if (!Predicate.isString(worker) || !Predicate.isString(computer) || !computer)
      return yield* Effect.fail(new Invalid("Choose a computer for this task."));

    const rows = yield* sql`SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
      JOIN bot_tool_calls c ON c.turn_id=t.id AND c.id=${call.id}
      WHERE t.bot_id=${botId} AND t.id=${call.turn_id} AND ${desktopRequest(sql)}
      AND c.tool->>'source'='platform' AND c.tool->>'name'='start_thread'
      AND c.arguments->>'required_agent_tool'='desktop' AND c.arguments->>'worker_id'=${worker}`;

    if (!rows.length)
      return yield* Effect.fail(new Invalid("Ask to use the desktop in a private message to this bot."));

    return create(bots.BotApprovalRuleSchema, {
      id: Bun.randomUUIDv7(),
      kind: "desktop",
      targetId: worker,
      toolName: yield* desktopRevision(sql, owner, worker),
      label: desktopLabel + computer,
    });
  });
}

export function requireDesktopDecision(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  turnId: string,
  id: string,
  worker: string,
) {
  return Effect.gen(function* () {
    const current = yield* desktopRevision(sql, owner, worker);

    const [card] = yield* sql`SELECT 1 FROM bot_approvals a JOIN bots b ON b.id=a.bot_id
      JOIN bot_tool_calls c ON c.id=a.id AND c.turn_id=a.turn_id
      WHERE a.id=${id} AND a.bot_id=${botId} AND a.turn_id=${turnId}
        AND b.owner_user_id=${owner} AND b.archived_at IS NULL AND b.deleted_at IS NULL AND b.moved_to IS NULL
        AND c.tool->>'source'='platform' AND c.tool->>'name'='start_thread'
        AND c.arguments->>'required_agent_tool'='desktop' AND c.arguments->>'worker_id'=${worker}
        AND a.kind='approval' AND a.status='approved'
        AND a.rule_options->0->>'kind'='desktop' AND a.rule_options->0->>'targetId'=${worker}
        AND a.rule_options->0->>'toolName'=${current}
        AND ((a.allowed_by_rule IS NULL AND a.answered_at IS NOT NULL) OR EXISTS (
          SELECT 1 FROM bot_approval_rules r WHERE CAST(r.id AS TEXT)=a.allowed_by_rule->>'id'
            AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id AND r.revoked_at IS NULL
            AND r.kind='desktop' AND r.target_id=${worker} AND r.tool_name=${current}))`;

    if (!card) return yield* Effect.fail(new Invalid("Desktop access needs approval for this bot and computer."));
  });
}

/** Admission and commit both compare the proposal to the original, including the task and selected worker. */
export function checkDesktopTask(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall, saved: StoredCall) {
  return Effect.gen(function* () {
    if (!desktopTask(saved) && !desktopTask(call)) return;
    const worker = saved.arguments["worker_id"];
    const original = saved.arguments;

    const normalized = {
      ...original,
      project_id: original["project_id"] === "scratch" ? call.arguments["project_id"] : original["project_id"],
      workspace_id: Predicate.isString(original["workspace_id"]) ? original["workspace_id"].toLowerCase() : undefined,
    };

    if (!Predicate.isString(worker) || !isDeepStrictEqual(normalized, call.arguments))
      return yield* Effect.fail(new Invalid("The desktop task changed. Request it again."));

    const [bot] = yield* sql<{
      owner_user_id: string;
    }>`SELECT b.owner_user_id FROM bots b JOIN bot_turns t ON t.bot_id=b.id
      JOIN bot_messages m ON m.turn_id=t.id WHERE b.id=${turn.bot_id} AND t.id=${turn.id} AND ${desktopRequest(sql)}`;

    if (!bot) return yield* Effect.fail(new Invalid("Desktop access requires a private message from the owner."));
    yield* requireDesktopDecision(sql, bot.owner_user_id, turn.bot_id, turn.id, saved.id, worker);
  });
}

/** A bot cannot acquire Desktop through an ordinary thread, a follow-up or a steer into another turn. */
export function requireLocalBotDesktop(owner: string, worker: string, thread: string, turn: string) {
  return Effect.gen(function* () {
    if (yield* botDesktopOrigin(turn, true))
      return yield* Effect.fail(new Invalid("Start a separate desktop task in bot chat."));
    yield* checkLocalTurn(yield* SqlClient.SqlClient, owner, worker, thread, turn);
  });
}

function checkLocalTurn(sql: SqlClient.SqlClient, owner: string, worker: string, thread: string, turn: string) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      bot: number | boolean;
      bot_id: string | null;
      turn_id: string | null;
      call_id: string | null;
    }>`SELECT u.trigger='bot' OR u.bot_call_id IS NOT NULL OR u.input->>'roomDelegatingBotId' IS NOT NULL OR EXISTS (
        SELECT 1 FROM interaction_requests q WHERE q.question_call_id=u.agent_call_id AND q.answered_by_bot_id IS NOT NULL
      ) AS bot, w.bot_id, c.turn_id, w.call_id
      FROM turns u LEFT JOIN bot_thread_watches w ON w.call_id=u.bot_call_id
        AND w.target_turn_id=u.id AND w.target_thread_id=u.thread_id
      LEFT JOIN bot_tool_calls c ON c.id=w.call_id
      WHERE u.id=${turn} AND u.thread_id=${thread} AND u.status='running'`;

    if (!row) return yield* Effect.fail(new Invalid("Start a separate desktop task in bot chat."));

    if (!row.bot) return;

    if (
      !row.bot_id ||
      !row.call_id ||
      !row.turn_id ||
      !(yield* sql`SELECT 1 WHERE ${botThreadConnection(sql, owner)}`).length
    )
      return yield* Effect.fail(new Invalid("Desktop access is unavailable in this turn."));

    yield* requireDesktopDecision(sql, owner, row.bot_id, row.turn_id, row.call_id, worker);
  });
}

export function desktopIncludesFiles(call: StoredCall) {
  return desktopTask(call) && forwardingIds(call.arguments).length > 0;
}
