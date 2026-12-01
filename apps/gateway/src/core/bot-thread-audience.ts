import { isSqlite, databaseNow, textSet, uuidSet } from "../store/storage-sql.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import type { JsonValue } from "@canopy/domain";
import { botMemoryAccess } from "../bots/memory.ts";
import { isJsonArray } from "../bots/json.ts";
import { usesThreadConnection } from "../bots/thread-tools.ts";
import { Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { splitId } from "@canopy/domain/computers";
import { isUuid } from "../store/agent-bus-queries.ts";
import { Invalid } from "../store/errors.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { canSendToProjectThread } from "./bot-project-thread-control.ts";
import { sharedDelegatedThreads } from "./bot-shared-threads.ts";
import { forwardingIds } from "./bot-files.ts";

export const THREAD_AUDIENCE_ERROR = "Choose a thread delegated from this conversation, or start a new thread here.";

/**
 * Only the scheduler assigns the wakeup key with the stored positive hop. That receipt survives a
 * harness retry moving the input message. Every ancestor consumes one hop and belongs to the same bot.
 */
function priorWakeupTurns(sql: SqlClient.SqlClient, turn: BotTurn) {
  return sql<{ turn_id: string }>`WITH RECURSIVE lineage(turn_id, source_turn_id, hops) AS (
    SELECT ${isSqlite(sql) ? sql`NULL, ${turn.id}` : sql`CAST(NULL AS uuid), CAST(${turn.id} AS uuid)`}, CAST(${turn.hops} AS INTEGER) + 1
    UNION ALL
    SELECT t.id, c.turn_id, t.hops
    FROM lineage l
    JOIN bot_turns t ON t.id=l.source_turn_id AND t.bot_id=${turn.bot_id} AND t.hops=l.hops-1
    JOIN bot_wakeups w ON w.id=${
      isSqlite(sql)
        ? sql`substr(t.client_request_id,8)`
        : sql`CASE
      WHEN starts_with(t.client_request_id,'wakeup:') AND pg_input_is_valid(substr(t.client_request_id,8),'uuid')
      THEN CAST(substr(t.client_request_id,8) AS uuid) END`
    }
      AND t.client_request_id='wakeup:' || CAST(w.id AS TEXT)
      AND w.bot_id=t.bot_id AND w.hops=t.hops AND w.hops>0 AND w.delivered
    JOIN bot_tool_calls c ON c.id=w.id AND c.tool->>'source'='platform' AND c.tool->>'name'='schedule_wakeup'
    WHERE t.conversation_id IS NULL AND t.routine_id IS NULL AND t.handoff_configuration IS NULL
      AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
  ) SELECT turn_id FROM lineage WHERE turn_id<>${turn.id}`;
}

/** The lease, durable input and reply recipient determine capability even when a native bot session is reused. */
export async function botThreadAudience(core: GatewayCore, turn: BotTurn): Promise<string> {
  const { actions, options } = core[coreState];
  const access = await actions.run(SqlClient.SqlClient.use((sql) => botMemoryAccess(sql, options.userId, turn)));

  if (access.conversationId) return `conversation:${turn.bot_id}:${access.conversationId}`;
  const scope = access.scopes[0];

  // Routine and trigger runs read the owner's threads; a trigger also needs them to inspect its events.
  if (scope?.kind === "bot" && (access.canWrite || access.trigger)) return "";

  if (scope?.kind === "bot" && turn.routine_id) return `routine:${scope.botId}:${turn.routine_id}`;

  return `turn:${turn.bot_id}:${turn.id}`;
}

/**
 * The private turns a parked continuation continues, newest first: each `parked:` request names a parked card of
 * this bot, whose turn asked it. Only private, verified edges are followed.
 */
function parkedOrigins(sql: SqlClient.SqlClient, turn: BotTurn) {
  return sql<BotTurn>`WITH RECURSIVE chain(id, depth) AS (
    SELECT ${isSqlite(sql) ? sql`${turn.id}` : sql`CAST(${turn.id} AS uuid)`}, 0
    UNION ALL
    SELECT a.turn_id, c.depth + 1 FROM chain c
    JOIN bot_turns t ON t.id = c.id
    JOIN bot_approvals a ON t.client_request_id = 'parked:' || a.id AND a.parked AND a.bot_id = ${turn.bot_id}
    JOIN bot_turns src ON src.id = a.turn_id AND src.bot_id = a.bot_id AND src.conversation_id IS NULL
      AND src.routine_id IS NULL AND src.reply_to_bot_id IS NULL
    WHERE c.depth < 16
  ) SELECT t.* FROM chain c JOIN bot_turns t ON t.id = c.id WHERE c.depth > 0 ORDER BY c.depth`;
}

/**
 * An empty list means an owner-wide read. Continuing a delegation can include prior wakeup turns, also through
 * parked continuations of a wakeup.
 */
export async function botThreadAudiences(core: GatewayCore, turn: BotTurn, includePriorWakeups: boolean) {
  const current = await botThreadAudience(core, turn);

  if (!current) return [];

  if (!includePriorWakeups || !current.startsWith("turn:")) return [current];
  const { actions } = core[coreState];

  const origins = turn.client_request_id.startsWith("parked:")
    ? await actions.run(SqlClient.SqlClient.use((sql) => parkedOrigins(sql, turn)))
    : [];

  const root = origins.at(-1) ?? turn;

  const ancestors = root.client_request_id.startsWith("wakeup:")
    ? await actions.run(SqlClient.SqlClient.use((sql) => priorWakeupTurns(sql, root)))
    : [];

  return [
    current,
    ...[...origins.map((t) => t.id), ...ancestors.map(({ turn_id }) => turn_id)].map(
      (id) => `turn:${turn.bot_id}:${id}`,
    ),
  ];
}

export async function requireThreadAudience(
  core: GatewayCore,
  id: string,
  audiences: readonly string[],
  writing: boolean,
) {
  if (!audiences.length && !writing) return;

  if (!(await matchesThreadAudience(core, id, audiences))) throw new Invalid(THREAD_AUDIENCE_ERROR);
}

async function matchesThreadAudience(core: GatewayCore, id: string, audiences: readonly string[]) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use(
      (sql) =>
        sql`SELECT id FROM threads WHERE id=${id} AND owner_user_id=${options.userId}
      AND deleted_at IS NULL AND moved_to IS NULL AND memory_audience IN (${textSet(sql, audiences.length ? audiences : [""])})`,
    ),
  );

  return rows.length > 0;
}

/** Project-scope sends can cross audiences without granting a route back into the source conversation. */
export async function authorizeBotThreadMessage(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  id: string,
  audiences: readonly string[],
  mode: "prepare" | "execute",
) {
  const projectTextOnly = !forwardingIds(call.arguments).length;

  if (audiences.length) {
    if ((await matchesThreadAudience(core, id, audiences)) || (await sharedDelegatedThreads(core, turn, id)).length)
      return;

    if (projectTextOnly && (await canSendToProjectThread(core, turn, id))) return { projectControl: true as const };
    throw new Invalid(THREAD_AUDIENCE_ERROR);
  }

  const { actions, options } = core[coreState];

  const [target] = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string; title: string; restricted: boolean; approved: boolean }>`
      SELECT t.id, t.title, t.memory_audience<>'' AS restricted,
        EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=${call.id} AND a.bot_id=${turn.bot_id}
          AND a.turn_id=${turn.id} AND a.restricted_thread_id=t.id AND a.kind='approval' AND a.status='approved'
          AND a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL) AS approved
      FROM threads t WHERE t.id=${id} AND t.owner_user_id=${options.userId}
        AND t.deleted_at IS NULL AND t.moved_to IS NULL AND (t.memory_audience='' OR t.archived_at IS NULL)`,
    ),
  );

  if (!target) throw new Invalid(THREAD_AUDIENCE_ERROR);

  if (!target.restricted || (await sharedDelegatedThreads(core, turn, id)).length) return;

  if (projectTextOnly && (await canSendToProjectThread(core, turn, id))) return { projectControl: true as const };

  if (mode === "execute" && !target.approved) throw new Invalid("Sending to this thread needs your approval.");

  return { restrictedThread: { id: target.id, title: target.title } };
}

/** A private callback can answer its delivered question without opening the watched thread's transcript. */
async function deliveredQuestion(core: GatewayCore, turn: BotTurn, call: StoredCall) {
  const id = call.arguments["thread_id"];

  if (!Predicate.isString(id) || !isUuid(id) || !["answer_interaction", "read_thread"].includes(call.tool.name)) return;
  const { actions, options } = core[coreState];

  const [row] = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ request_id: string }>`
    SELECT d.request_id FROM bot_thread_question_deliveries d
    JOIN bot_thread_watches w ON w.call_id=d.call_id
    JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns origin ON origin.id=c.turn_id AND origin.bot_id=w.bot_id
    JOIN threads th ON th.id=w.target_thread_id AND th.owner_user_id=${options.userId}
    JOIN interaction_requests q ON q.id=d.request_id AND q.thread_id=th.id AND q.status='pending'
    JOIN bot_turns t ON t.bot_id=w.bot_id
    LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='input'
    WHERE t.id=${turn.id} AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
      AND th.id=${id} AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL
      AND t.conversation_id IS NULL AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
      AND t.client_request_id=('thread-question:' || d.call_id || ':' || d.request_id)
      AND t.hops=w.hops AND origin.conversation_id IS NULL AND t.routine_id IS NOT DISTINCT FROM origin.routine_id
      AND (t.routine_id IS NOT NULL OR (m.sender_id=CAST(th.id AS TEXT) AND m.kind='event'))`,
    ),
  );

  if (row && (call.tool.name === "read_thread" || call.arguments["request_id"] === row.request_id))
    return row.request_id;

  return undefined;
}

/** Check before any approval preview or history fetch. Remote history is attested by its own home. */
/** An event trigger run: it reads the owner's threads, but none delegated from an external conversation. */
export async function triggerThreadReads(core: GatewayCore, turn: BotTurn) {
  if (!turn.routine_id) return false;
  const { actions } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use((sql) => sql`SELECT 1 FROM bot_routines WHERE id=${turn.routine_id} AND kind='trigger'`),
  );

  return rows.length > 0;
}

const TRIGGER_THREAD_ERROR =
  "Event trigger runs read threads of this computer that were not delegated from a conversation.";

type Argument = [string, JsonValue | undefined];

function threadArguments(call: StoredCall): Argument[] {
  const ids = call.tool.name === "archive_threads" ? call.arguments["thread_ids"] : undefined;

  return [
    ["thread_id", call.arguments["thread_id"]],
    ["parent_thread_id", call.arguments["parent_thread_id"]],
    ...(isJsonArray(ids) ? ids.map((id): Argument => ["thread_id", id]) : []),
  ];
}

async function requireTriggerThreads(core: GatewayCore, call: StoredCall) {
  const { actions, options } = core[coreState];

  const nested = call.arguments["new_thread"];

  // A schedule's new thread can name its parent too.
  const parent =
    Predicate.isObject(nested) && !Array.isArray(nested) && "parent_thread_id" in nested
      ? nested["parent_thread_id"]
      : undefined;

  const refs: Argument[] = [
    ...threadArguments(call),
    ...["request_id", "schedule_id"].map((key): Argument => [key, call.arguments[key]]),
    ["parent_thread_id", parent],
  ];

  for (const [key, id] of refs) {
    // A reminder of this bot is not a platform schedule.
    if (!Predicate.isString(id) || (key === "schedule_id" && call.arguments["scope"] === "wakeup")) continue;
    const ref = ["request_id", "schedule_id"].includes(key) ? id : (core.computers?.redirects.map("thread", id) ?? id);

    if (splitId(ref).node || !isUuid(ref)) throw new Invalid(TRIGGER_THREAD_ERROR);

    const rows = await actions.run(SqlClient.SqlClient.use((sql) => triggerTarget(sql, options.userId, key, ref)));

    if (!rows.length) throw new Invalid(TRIGGER_THREAD_ERROR);
  }
}

/** The thread, request or schedule a trigger run names, if it may use it. */
function triggerTarget(sql: SqlClient.SqlClient, owner: string, key: string, ref: string) {
  switch (key) {
    case "request_id":
      return sql`SELECT 1 FROM interaction_requests i JOIN threads t ON t.id=i.thread_id WHERE i.id=${ref}
        AND t.owner_user_id=${owner} AND t.memory_audience NOT LIKE 'conversation:%'`;
    case "schedule_id":
      return sql`SELECT 1 FROM schedules s WHERE s.id=${ref} AND ${triggerSchedule(sql, owner)}`;
    default:
      return sql`SELECT 1 FROM threads WHERE id=${ref} AND owner_user_id=${owner}
        AND memory_audience NOT LIKE 'conversation:%'`;
  }
}

/** A schedule `s` of the owner that neither it nor its thread works for an external conversation. */
const triggerSchedule = (sql: SqlClient.SqlClient, owner: string) =>
  sql`EXISTS (SELECT 1 FROM projects p WHERE p.id=s.project_id AND p.owner_user_id=${owner})
    AND s.memory_audience NOT LIKE 'conversation:%' AND (s.thread_id IS NULL OR EXISTS (SELECT 1 FROM threads t
      WHERE t.id=s.thread_id AND t.memory_audience NOT LIKE 'conversation:%'))`;

/** Of these schedules, the ones an event trigger run may list. */
export async function triggerListableSchedules(core: GatewayCore, ids: readonly string[]) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string }>`SELECT s.id FROM schedules s WHERE s.id IN (${uuidSet(sql, ids.filter(isUuid))})
        AND ${triggerSchedule(sql, options.userId)}`,
    ),
  );

  return new Set(rows.map((row) => row.id));
}

/** Of these local threads, the ones an event trigger run may list. */
export async function triggerListableThreads(core: GatewayCore, ids: readonly string[]) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string }>`SELECT id FROM threads WHERE id IN (${uuidSet(sql, ids.filter(isUuid))})
        AND owner_user_id=${options.userId} AND memory_audience NOT LIKE 'conversation:%'`,
    ),
  );

  return new Set(rows.map((row) => row.id));
}

export async function authorizeBotThreadCall(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  mode: "prepare" | "execute" = "execute",
) {
  if (
    call.tool.source !== "platform" ||
    (!usesThreadConnection(call.tool.name) && call.tool.name !== "send_bot_message")
  )
    return;

  if (await triggerThreadReads(core, turn)) await requireTriggerThreads(core, call);
  const name = call.tool.name;
  const audiences = await botThreadAudiences(core, turn, ["get_thread", "read_thread", "send_message"].includes(name));

  const keys = ["request_id", "bot_id"];

  if (name === "start_thread" || name === "fork_thread") keys.push("workspace_id", "project_id");

  const threads = threadArguments(call);

  for (const [key, id] of [...threads, ...keys.map((key): Argument => [key, call.arguments[key]])]) {
    if (!Predicate.isString(id)) continue;

    const ref =
      key === "thread_id" || key === "parent_thread_id"
        ? (core.computers?.redirects.map("thread", id) ?? id)
        : key === "bot_id"
          ? (core.computers?.redirects.map("bot", id) ?? id)
          : id;

    // A bot exchange can cross homes because the destination must accept an isolated bot turn.
    if (name === "send_bot_message" && key === "bot_id" && !turn.conversation_id) continue;

    if (audiences.length && splitId(ref).node)
      throw new Invalid("Choose a thread on this computer for delegated work from this conversation.");
  }

  if (
    audiences.length &&
    (["create_schedule", "update_schedule", "set_schedule_status"].includes(name) ||
      (["list_schedules", "cancel_schedule"].includes(name) && call.arguments["scope"] !== "wakeup"))
  )
    throw new Invalid("Platform schedules are unavailable to this conversation.");

  if (audiences.length) {
    const id = call.arguments["thread_id"];

    if (Predicate.isString(id) && ["get_thread", "read_thread", "answer_interaction"].includes(name)) {
      const ref = core.computers?.redirects.map("thread", id) ?? id;

      if ((await sharedDelegatedThreads(core, turn, ref)).length) return;
    }

    const question = await deliveredQuestion(core, turn, call);

    if (question) return { questionId: question };
  }

  const writing = ["start_thread", "fork_thread", "set_goal", "answer_interaction"].includes(name);

  for (const [, target] of threads) {
    if (!Predicate.isString(target)) continue;
    const ref = core.computers?.redirects.map("thread", target) ?? target;

    if (splitId(ref).node) continue;

    if (name === "send_message") {
      const access = await authorizeBotThreadMessage(core, turn, call, ref, audiences, mode);

      if (access) return access;
    } else await requireThreadAudience(core, ref, audiences, writing);
  }

  return undefined;
}
