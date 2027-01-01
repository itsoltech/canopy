import { createHash } from "node:crypto";
import type { JsonObject } from "@canopy/domain";
import { isDeepStrictEqual } from "node:util";
import { create } from "@bufbuild/protobuf";
import { bots, PermissionMode } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { remoteDesktopNames } from "@canopy/domain/remote-desktop-tools";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { desktopConsentContext } from "../store/desktop-consent.ts";
import { canonicalJson } from "../store/instance-config.ts";
import { desktopDataNotice, desktopInputNotice } from "../desktop-action.ts";
import { botDesktopOrigin } from "./desktop-origin.ts";
import { Invalid } from "../store/errors.ts";
import { threadDefaults, type Stored } from "../store/settings-row.ts";
import { botConfiguration } from "./configuration.ts";
import { botThreadPermission } from "./thread-permission.ts";
import { jsonRows } from "./storage.ts";
import { botThreadConnection, ownerModule } from "../store/module-access.ts";
import { forwardingIds } from "./forwarding.ts";
import type { BotRow, BotTurn, StoredCall } from "./types.ts";

export const directDesktopNotice = `Until this reply ends, the bot can see and control apps on this computer. ${desktopDataNotice} ${desktopInputNotice} Stop the reply to end access.`;

export const desktopAccessNotice = `The agent can see and control apps on this computer. ${desktopDataNotice} ${desktopInputNotice} Some actions may still need your permission.`;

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

// A previous approval never covered the broader set of actions, even on a linked computer.
export const desktopRuleVersion = "mcp-v1:";

export function desktopRuleKey(sql: SqlClient.SqlClient, owner: string, worker: string) {
  // A linked worker has a qualified id. Its gateway checks the local tool grant at use time.
  if (splitId(worker).node) return Effect.succeed(desktopRuleVersion + "linked");

  return desktopConsentContext(owner, worker, false).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.map((context) => desktopRuleVersion + context.revision),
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

    const direct = call.tool.name === "use_desktop";

    if (direct && (yield* directCard(sql, botId, call.turn_id, worker)))
      return yield* Effect.fail(
        new Invalid("This computer already has a decision or a pending request for this reply."),
      );

    const rows = yield* sql`SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
      JOIN bot_tool_calls c ON c.turn_id=t.id AND c.id=${call.id}
      WHERE t.bot_id=${botId} AND t.id=${call.turn_id} AND ${desktopRequest(sql)}
      AND c.tool->>'source'='platform' AND c.tool->>'name'=${call.tool.name}
      AND ${direct ? sql`1=1` : sql`c.arguments->>'required_agent_tool'='desktop'`} AND c.arguments->>'worker_id'=${worker}`;

    if (!rows.length)
      return yield* Effect.fail(new Invalid("Ask to use the desktop in a private message to this bot."));

    const toolName = yield* desktopRuleKey(sql, owner, worker);
    const grant = call.arguments["desktop_grant_revision"];

    if (
      direct &&
      (!Predicate.isString(grant) || !grant || (!splitId(worker).node && desktopRuleVersion + grant !== toolName))
    )
      return yield* Effect.fail(new Invalid("Desktop access changed. Request access again."));

    return create(bots.BotApprovalRuleSchema, {
      id: Bun.randomUUIDv7(),
      kind: "desktop",
      targetId: worker,
      toolName,
      ...(direct && Predicate.isString(grant) && { desktopGrantRevision: grant }),
      label: desktopLabel + computer,
    });
  });
}

export function directCard(sql: SqlClient.SqlClient, botId: string, turnId: string, worker: string) {
  return sql<{
    id: string;
    status: string;
    revision: string | null;
  }>`SELECT a.id,a.status,a.rule_options->0->>'desktopGrantRevision' AS revision FROM bot_approvals a JOIN bot_tool_calls c ON c.turn_id=a.turn_id AND c.id=a.id
    WHERE a.turn_id=${turnId} AND a.bot_id=${botId} AND a.kind='approval'
    AND c.tool->>'source'='platform' AND c.tool->>'name'='use_desktop' AND c.arguments->>'worker_id'=${worker}
    ORDER BY a.created_at,a.id LIMIT 1`.pipe(Effect.map((rows) => rows[0]));
}

export function requireDesktopDecision(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  turnId: string,
  id: string,
  worker: string,
) {
  return checkDecision(sql, owner, botId, turnId, id, worker, false);
}

function checkDecision(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  turnId: string,
  id: string,
  worker: string,
  direct: boolean,
) {
  return Effect.gen(function* () {
    const current = yield* desktopRuleKey(sql, owner, worker);

    // A matched card carries the existing rule ID. On the first direct card, choosing
    // Always allow saves its option ID as the rule ID. Allow once creates no row.
    const [card] = yield* sql<{
      rule_id: string | null;
    }>`SELECT r.id AS rule_id FROM bot_approvals a JOIN bots b ON b.id=a.bot_id
      JOIN bot_tool_calls c ON c.id=a.id AND c.turn_id=a.turn_id
      LEFT JOIN bot_approval_rules r ON r.id=CASE WHEN a.allowed_by_rule IS NOT NULL
        THEN a.allowed_by_rule->>'id' ELSE ${direct ? sql`a.rule_options->0->>'id'` : sql`NULL`} END
        AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id
        AND r.kind='desktop' AND r.target_id=${worker} AND r.tool_name=${current}
      WHERE a.id=${id} AND a.bot_id=${botId} AND a.turn_id=${turnId}
        AND b.owner_user_id=${owner} AND b.archived_at IS NULL AND b.deleted_at IS NULL AND b.moved_to IS NULL
        AND c.tool->>'source'='platform' AND c.arguments->>'worker_id'=${worker}
        AND ${direct ? sql`c.tool->>'name'='use_desktop'` : sql`c.tool->>'name'='start_thread' AND c.arguments->>'required_agent_tool'='desktop'`}
        AND a.kind='approval' AND a.status='approved'
        AND a.rule_options->0->>'kind'='desktop' AND a.rule_options->0->>'targetId'=${worker}
        AND a.rule_options->0->>'toolName'=${current}
        AND r.revoked_at IS NULL
        AND ((a.allowed_by_rule IS NULL AND a.answered_at IS NOT NULL)
          OR (a.allowed_by_rule IS NOT NULL AND r.id IS NOT NULL))`;

    if (!card) return yield* Effect.fail(new Invalid("Desktop access needs approval for this bot and computer."));

    return card.rule_id;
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

export function directOwner(sql: SqlClient.SqlClient, botId: string, turnId: string, browser = false) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      owner_user_id: string;
      configuration: BotRow["configuration"];
      settings: Stored | null;
    }>`SELECT b.owner_user_id,b.configuration,us.settings FROM bots b JOIN bot_turns t ON b.id=t.bot_id
       JOIN bot_messages m ON m.turn_id=t.id LEFT JOIN user_settings us ON us.user_id=b.owner_user_id
       WHERE b.id=${botId} AND t.id=${turnId} AND t.status='running' AND ${desktopRequest(sql)}
       AND ${ownerModule(sql, sql`b.owner_user_id`, "bots")}
       AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.id AND h.outcome IS NOT NULL)`.pipe(
      jsonRows(sql, "configuration", "settings"),
    );

    if (
      !row ||
      (browser && botConfiguration(row).webAccess === false) ||
      botThreadPermission(botConfiguration(row), threadDefaults(row.settings ?? {}).permissionMode) ===
        PermissionMode.READ_ONLY
    )
      return yield* Effect.fail(new Invalid("Desktop access is unavailable in this turn."));

    return row.owner_user_id;
  });
}

export function requireDirectDesktop(
  sql: SqlClient.SqlClient,
  owner: string | undefined,
  botId: string,
  turnId: string,
  worker: string,
) {
  return Effect.gen(function* () {
    const card = yield* directCard(sql, botId, turnId, worker);

    const user = yield* directOwner(sql, botId, turnId);

    if (!card?.revision || (owner !== undefined && user !== owner))
      return yield* Effect.fail(new Invalid("Desktop access requires the owner's approval."));
    const ruleId = yield* checkDecision(sql, user, botId, turnId, card.id, worker, true);

    return { revision: card.revision, ruleId };
  });
}

/** Keep private inputs out of the receipt but bind every field to the same turn and call on replay. */
export function directReceiptArgs(turnId: string, key: string, args: JsonObject): JsonObject {
  const { operation, worker_id, name } = args;

  // Planning precedes validation. Bind the entire native request so even misplaced
  // text, keys, search terms and window titles stay out of rejected receipts.
  if (operation === "mcp" || operation === "catalog") {
    const digest = createHash("sha256")
      .update(canonicalJson([turnId, key, args]))
      .digest("hex");

    return {
      operation,
      ...(Predicate.isString(worker_id) && isEntityId(worker_id) && { worker_id }),
      ...(Predicate.isString(name) && remoteDesktopNames.has(name) && { name }),
      arguments: { digest },
    };
  }

  const stored = { ...args };

  // URLs can carry private query strings. Keep them out of receipts just like typed values.
  for (const field of ["value", "target", "arguments"]) {
    const value = args[field];

    if (value === undefined) continue;

    const digest = createHash("sha256")
      .update(canonicalJson([turnId, key, field, value]))
      .digest("hex");

    stored[field] = { digest };
  }

  return stored;
}

export function checkDirectDesktop(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall, saved: StoredCall) {
  return Effect.gen(function* () {
    if (saved.tool.source !== "platform" || saved.tool.name !== "use_desktop") return;
    const worker = saved.arguments["worker_id"];

    if (
      !Predicate.isString(worker) ||
      !isDeepStrictEqual(saved.arguments, directReceiptArgs(turn.id, saved.call_key, call.arguments))
    )
      return yield* Effect.fail(new Invalid("The desktop operation changed."));

    const grant = yield* requireDirectDesktop(sql, undefined, turn.bot_id, turn.id, worker);

    return { ...grant, session: "bot-" + turn.id };
  });
}
