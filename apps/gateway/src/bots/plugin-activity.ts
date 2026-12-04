import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect, Predicate } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { activityMessage, activityTextPrefix } from "../store/plugin-activity-message.ts";
import { activityLabel } from "../messengers/bot-activity.ts";
import { ownerBotInput } from "../messengers/owner-turn.ts";
import { resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import { databaseNow, isSqlite, uuidSet } from "./storage.ts";

type Client = SqlClient.SqlClient;

type Scope = { kind: "current"; botId?: string } | { kind: "project" } | { kind: "gateway" };

type Time = string | Date;

const recentMessageLimit = 64;

interface BotCandidate {
  id: string;
  name: string | null;
  state: string;
  activity_at: Time;
}

interface BotActivityCandidate {
  actor: ui.PluginActivityActor;
  activityAt: string;
}

interface MessageRow {
  id: string;
  turn_id: string;
  role: "user" | "bot";
  created_at: Time;
}

function iso(value: Time) {
  return Predicate.isString(value) ? value : value.toISOString();
}

function localOwnerBot(sql: Client, owner: string) {
  return sql`b.owner_user_id=${owner} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
    AND ${ownerModule(sql, owner, "bots")}`;
}

/** The turn must have an actual owner input before it can expose tools or usage. */
function privateOwnerTurn(sql: Client) {
  return sql`EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.messenger_label IS NULL
    AND ${ownerBotInput(sql)})`;
}

function activeTurns(sql: Client, bot: Statement.Fragment, limit: number) {
  return sql`SELECT t.id FROM bot_turns t WHERE t.bot_id=${bot}
    AND t.status IN ('queued','running','waiting') AND (t.status<>'running' OR t.lease_until>${databaseNow(sql)})
    AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.id AND h.outcome IS NOT NULL)
    AND ${privateOwnerTurn(sql)}
    ORDER BY CASE t.status WHEN 'waiting' THEN 0 WHEN 'running' THEN 1 ELSE 2 END,t.created_at DESC,t.id DESC
    LIMIT ${limit}`;
}

/** Probe a bounded tail of the conversation index even when all recent messages are external. */
function recentPrivateMessages(sql: Client, bot: Statement.Fragment, repliesFor?: string) {
  const audience = repliesFor
    ? sql`m.sender_id=CAST(t.bot_id AS TEXT) AND m.recipient_id='user'
      AND m.message_key='answer' AND t.status='completed' AND ${resetPrivateMessageFloor(sql, repliesFor)}`
    : sql`((m.sender_id='user' AND m.recipient_id=CAST(t.bot_id AS TEXT))
      OR (m.sender_id=CAST(t.bot_id AS TEXT) AND m.recipient_id='user'))`;

  return sql`
    SELECT m.id,m.turn_id,m.created_at,m.seq,CASE m.sender_id WHEN 'user' THEN 'user' ELSE 'bot' END AS role
    FROM (SELECT id,turn_id,created_at,sender_id,recipient_id,kind,message_key,exchange_id,messenger_label,seq
      FROM bot_messages WHERE bot_id=${bot} ORDER BY seq DESC LIMIT ${recentMessageLimit}) m
    JOIN bot_turns t ON t.id=m.turn_id AND t.bot_id=${bot}
    WHERE m.kind='message' AND m.exchange_id IS NULL AND m.messenger_label IS NULL
      AND ${audience} AND ${privateOwnerTurn(sql)}`;
}

function recentReplies(sql: Client, owner: string, botId: string) {
  return sql<MessageRow & { text_prefix: string | Uint8Array }>`
    SELECT recent.id,recent.turn_id,recent.created_at,recent.role,${activityTextPrefix(sql, sql`m.text`)} AS text_prefix
    FROM bots b CROSS JOIN (${recentPrivateMessages(sql, sql`${botId}`, botId)}) recent
    JOIN bot_messages m ON m.id=recent.id
    WHERE b.id=${botId} AND ${localOwnerBot(sql, owner)} AND trim(m.text)<>''
    ORDER BY recent.seq DESC LIMIT 2`.pipe(
    Effect.map((rows) => rows.map((row) => activityMessage(row.id, row.role, iso(row.created_at), row.text_prefix))),
  );
}

function listCandidates(sql: Client, owner: string, scopedBotId: string | undefined, limit: number) {
  const named = isSqlite(sql)
    ? sql`json_type(b.configuration,'$.name')='text'`
    : sql`jsonb_typeof(b.configuration->'name')='string'`;

  return sql<BotCandidate>`WITH candidates AS MATERIALIZED (
      SELECT b.id,CASE WHEN ${named} THEN substr(b.configuration->>'name',1,120) END AS name,b.created_at,
        (${activeTurns(sql, sql`b.id`, 1)}) AS active_id,
        (SELECT recent.id FROM (${recentPrivateMessages(sql, sql`b.id`)}) recent
          ORDER BY recent.seq DESC LIMIT 1) AS recent_id
      FROM bots b WHERE ${localOwnerBot(sql, owner)}
        ${scopedBotId ? sql`AND b.id=${scopedBotId}` : sql``}
    )
    SELECT b.id,b.name,
      CASE WHEN active.id IS NOT NULL THEN coalesce((
        SELECT CASE a.kind WHEN 'question' THEN 'answer' ELSE 'approval' END
        FROM bot_approvals a WHERE a.bot_id=b.id AND a.turn_id=active.id AND a.status='pending' AND NOT a.parked
          AND (a.expires_at IS NULL OR a.expires_at>${databaseNow(sql)})
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1), 'working')
        WHEN last_turn.status IN ('completed','failed') THEN last_turn.status ELSE 'idle' END AS state,
      coalesce(active.created_at,last_turn.finished_at,message.created_at,b.created_at) AS activity_at
    FROM candidates b
    LEFT JOIN bot_turns active ON active.id=b.active_id
    LEFT JOIN bot_messages message ON message.id=b.recent_id
    LEFT JOIN bot_turns last_turn ON last_turn.id=message.turn_id
    ORDER BY (active.id IS NOT NULL) DESC,activity_at DESC,b.id LIMIT ${limit}`;
}

function recentTools(sql: Client, owner: string, botId: string, turns: readonly string[]) {
  const named = isSqlite(sql) ? sql`json_type(c.tool,'$.name')='text'` : sql`jsonb_typeof(c.tool->'name')='string'`;

  const live = sql`t.status='running' AND t.lease_until>${databaseNow(sql)}
    AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.id AND h.outcome IS NOT NULL)`;

  return sql<{ id: string; name: string; status: string }>`
    SELECT c.id,substr(c.tool->>'name',1,120) AS name,
      CASE WHEN c.status='interrupted' OR (c.status='running' AND NOT coalesce((${live}),false)) THEN 'cancelled'
        WHEN c.status='completed' AND c.result->>'error' IS NOT NULL THEN 'failed'
        ELSE c.status END AS status
    FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id JOIN bots b ON b.id=t.bot_id
    WHERE b.id=${botId} AND ${localOwnerBot(sql, owner)} AND t.id IN (${uuidSet(sql, turns)})
      AND ${privateOwnerTurn(sql)} AND NOT c.linked_remote
      AND c.status IN ('running','completed','interrupted') AND ${named} AND trim(c.tool->>'name')<>''
    ORDER BY coalesce((c.status='running' AND ${live}),false) DESC,
      coalesce(t.finished_at,t.created_at) DESC,c.id DESC LIMIT 4`.pipe(
    Effect.map((rows) => rows.map((row) => ({ ...row, name: activityLabel(row.name) }))),
  );
}

function recentUsage(sql: Client, owner: string, botId: string, turns: readonly string[]) {
  return sql<{ input_tokens: string | null; output_tokens: string | null; cached_tokens: string | null }>`
    SELECT CAST(u.totals->>'inputTokens' AS TEXT) AS input_tokens,
      CAST(u.totals->>'outputTokens' AS TEXT) AS output_tokens,
      CAST(u.totals->>'cachedInputTokens' AS TEXT) AS cached_tokens
    FROM usage_counters u JOIN bot_turns t ON t.id=u.bot_turn_id JOIN bots b ON b.id=t.bot_id
    WHERE u.owner_user_id=${owner} AND u.subject_id=${`bot:${botId}`} AND u.bot_id=b.id
      AND b.id=${botId} AND ${localOwnerBot(sql, owner)} AND t.id IN (${uuidSet(sql, turns)})
      AND u.counter_id=CAST(t.id AS TEXT) AND ${privateOwnerTurn(sql)}
    ORDER BY t.created_at DESC,t.id DESC,u.first_bucket DESC,u.provider,u.model LIMIT 1`.pipe(
    Effect.map(([row]) =>
      row
        ? {
            inputTokens: BigInt(row.input_tokens ?? "0"),
            outputTokens: BigInt(row.output_tokens ?? "0"),
            cachedInputTokens: BigInt(row.cached_tokens ?? "0"),
          }
        : undefined,
    ),
  );
}

export function botActivityDetails(
  sql: Client,
  owner: string,
  actor: ui.PluginActivityActor,
  fields: ReadonlySet<string>,
) {
  return Effect.gen(function* () {
    if (fields.size === 0) return actor;

    const includeText = fields.has("messageText");
    const includeMetadata = !includeText && fields.has("messages");
    const includeTurnDetails = fields.has("tools") || fields.has("usage");

    if (includeText) actor.messages = yield* recentReplies(sql, owner, actor.id);

    if (!includeMetadata && !includeTurnDetails) return actor;

    const messages = yield* sql<MessageRow>`
      SELECT recent.id,recent.turn_id,recent.created_at,recent.role
      FROM bots b CROSS JOIN (${recentPrivateMessages(sql, sql`${actor.id}`)}) recent
      WHERE b.id=${actor.id} AND ${localOwnerBot(sql, owner)} ORDER BY recent.seq DESC`;

    if (includeMetadata)
      actor.messages = messages.slice(0, 2).map((m) => activityMessage(m.id, m.role, iso(m.created_at), null));

    if (includeTurnDetails) {
      const active = yield* sql<{ id: string }>`
        SELECT t.id FROM bot_turns t JOIN bots b ON b.id=t.bot_id
        WHERE b.id=${actor.id} AND ${localOwnerBot(sql, owner)}
          AND t.id IN (${activeTurns(sql, sql`${actor.id}`, 4)})`;

      const turns = [...new Set([...active.map((t) => t.id), ...messages.map((m) => m.turn_id)])];

      if (turns.length) {
        if (fields.has("tools"))
          actor.tools = (yield* recentTools(sql, owner, actor.id, turns)).map((tool) =>
            create(ui.PluginActivityToolSchema, tool),
          );

        if (fields.has("usage")) {
          const usage = yield* recentUsage(sql, owner, actor.id, turns);

          if (usage) actor.usage = create(ui.PluginActivityUsageSchema, usage);
        }
      }
    }

    return actor;
  });
}

export function botActivityCandidates(sql: Client, owner: string, scope: Scope, limit: number) {
  // Bot project grants permit access without making the bot a project member.
  if (limit <= 0 || scope.kind === "project" || (scope.kind === "current" && !scope.botId)) return Effect.succeed([]);

  return listCandidates(sql, owner, scope.kind === "current" ? scope.botId : undefined, Math.min(17, limit)).pipe(
    Effect.map((rows) =>
      rows.map((bot): BotActivityCandidate => {
        const actor = create(ui.PluginActivityActorSchema, {
          id: bot.id,
          kind: "bot",
          name: activityLabel(bot.name ?? ""),
          state: bot.state,
        });

        return { actor, activityAt: iso(bot.activity_at) };
      }),
    ),
  );
}
