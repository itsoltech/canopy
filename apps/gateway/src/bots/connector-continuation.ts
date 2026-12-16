import { privateContinuationRoute } from "../messengers/private-bot-run.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { AccountRow } from "../connectors/records.ts";
import { CONNECTOR_SETUP_EVENT } from "../messengers/bot-activity.ts";
import { Invalid } from "../store/errors.ts";
import {
  currentRequest,
  newerInput,
  reviewSource,
  continuationKey,
  type ContinuationTurn,
  type PendingRequest,
} from "./pending-source.ts";
import { ownerModule } from "../store/module-access.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import type { BotTurn, ToolSpec } from "./types.ts";

type Account = Pick<AccountRow, "id" | "owner_user_id" | "revision" | "auth_kind">;

const prefix = `activity:${CONNECTOR_SETUP_EVENT}:`;

function activeBot(sql: SqlClient.SqlClient, owner: string) {
  return sql`b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
    AND ${ownerModule(sql, owner, "bots")}`;
}

// A replacement card for the same account supersedes its predecessor even if
// the reviewer considered the new task independent.
function currentSetup(sql: SqlClient.SqlClient, owner: string, mode: "queue" | "review" | "admit") {
  return sql`b.owner_user_id=${owner} AND a.owner_user_id=b.owner_user_id
    AND (a.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=b.id))
    AND card.sender_id='activity' AND card.kind='event' AND card.recipient_id='user'
    AND card.exchange_id IS NULL AND t.bot_id=b.id AND t.status NOT IN ('failed','interrupted')
    AND NOT EXISTS (SELECT 1 FROM bot_messages newer WHERE newer.bot_id=b.id AND newer.seq>card.seq
      AND newer.sender_id='activity' AND newer.message_key LIKE ${prefix}||a.id||':%')
    AND ${currentRequest(sql, "connector", mode)}
    AND EXISTS (SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=card.turn_id AND c.status='completed'
      AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('add_connector','request_connector_sign_in')
      AND c.result->>'status'='awaiting_owner' AND c.result->>'id'=CAST(a.id AS TEXT)
      AND c.result->>'auth'=a.auth_kind)`;
}

// Keep the state on the existing activity card.
function setupSource(sql: SqlClient.SqlClient) {
  return sql`FROM connector_accounts a JOIN bots b ON b.owner_user_id=a.owner_user_id
    JOIN bot_messages card ON card.bot_id=b.id AND ${isSqlite(sql) ? sql`a.id` : sql`CAST(a.id AS TEXT)`}=substr(card.message_key,${prefix.length + 1},36)
    JOIN bot_turns t ON t.id=card.turn_id JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='input'`;
}

export function pendingConnectors(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return sql<PendingRequest>`SELECT card.id,'connector' AS kind,a.name AS target,a.auth_kind AS operation,
    m.id AS message_id, m.text AS task ${setupSource(sql)} ${reviewSource(sql, turn.id)}
    WHERE b.id=${turn.bot_id} AND t.status='completed' AND ${activeBot(sql, owner)}
      AND (card.message_key LIKE ${prefix}||a.id||':'||a.revision||':%'
        OR (card.message_key=${prefix}||a.id||':ready:'||a.revision AND EXISTS (
          SELECT 1 FROM bot_turns pending WHERE pending.bot_id=b.id AND pending.status='queued'
            AND pending.client_request_id='connector:'||card.id)))
      AND ${currentSetup(sql, owner, "review")}`;
}

/** Only a credential-only save carries a card across revisions. Retries can replace a rejected token. */
export function advanceConnectorSetup(sql: SqlClient.SqlClient, row: Account, revision: bigint) {
  const key = `${prefix}${row.id}:${row.revision}:`;
  const phase = row.auth_kind === "headers" ? sql`'test'` : sql`substr(message_key,${key.length + 1})`;

  // GLOB uses SQLite's case-sensitive (turn_id, message_key) index for this UUID prefix.
  const matches = isSqlite(sql) ? sql`card.message_key GLOB ${key + "*"}` : sql`card.message_key LIKE ${key + "%"}`;

  return sql`UPDATE bot_messages SET message_key=${`${prefix}${row.id}:${revision}:`}||${phase}
    WHERE id IN (SELECT card.id ${setupSource(sql)} WHERE a.id=${row.id}
        AND ${matches} AND ${activeBot(sql, row.owner_user_id)} AND ${currentSetup(sql, row.owner_user_id, "queue")})`;
}

/** Consume the card and queue its work in the same transaction as the successful OAuth exchange or MCP test. */
export function resumeConnectorSetup(sql: SqlClient.SqlClient, row: Account, phase: string) {
  const key = `${prefix}${row.id}:${row.revision}:`;

  return Effect.gen(function* () {
    const cards = yield* sql<{
      id: string;
      bot_id: string;
      turn_id: string;
      revision: string;
      message_id: string;
      namespace: string;
      active: boolean;
      reviewed: boolean;
    }>`
      SELECT ${activeBot(sql, row.owner_user_id)} AS active,EXISTS(SELECT 1 FROM bot_messages later WHERE ${newerInput(sql)}) AS reviewed,card.id,card.bot_id,card.turn_id,CAST(a.revision AS TEXT) AS revision,m.id AS message_id,a.namespace
      ${setupSource(sql)}
      WHERE a.id=${row.id} AND a.status='connected'
        AND card.message_key IN (${key + phase},${key + (row.auth_kind === "oauth" ? "oauth" : phase)})
        AND ${currentSetup(sql, row.owner_user_id, "queue")}`;

    for (const card of cards) {
      // A test that succeeded during suspension must not start work when the account is tested again.
      const state = card.active ? "ready" : "closed";
      yield* sql`UPDATE bot_messages SET message_key=${`${prefix}${row.id}:${state}:${card.revision}`} WHERE id=${card.id}`;

      if (!card.active) continue;

      const input = [
        `Connector account ${row.id} is connected. Its tools start with ${card.namespace.slice(0, 39)}__.`,
        `Resume only the owner's request in message ${card.message_id} (turn ${card.turn_id}).`,
        ...(card.reviewed
          ? [
              "A newer topic was discussed. Only read-only checks for this account are available. Ask for fresh instructions before making changes.",
            ]
          : []),
        "Verify access before reporting success. Continue unfinished work within the original scope. Do not repeat completed actions or switch accounts. If the request is unclear, report the connection only.",
      ].join(" ");

      yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,hops)
        VALUES (${Bun.randomUUIDv7()},${card.bot_id},${`connector:${card.id}`},${input},1)
        ON CONFLICT(bot_id,client_request_id) DO NOTHING`;
      yield* sql`UPDATE bots SET revision=revision+1,updated_at=${databaseNow(sql)} WHERE id=${card.bot_id}`;
    }
  });
}

// Unrelated topic decisions preserve only scoped reads. A missing grant or
// unreviewed newer message blocks every tool, including already planned calls.
export function connectorReadScope(sql: SqlClient.SqlClient, turn: ContinuationTurn, owner?: string) {
  return Effect.gen(function* () {
    const key = yield* continuationKey(sql, turn, "connector:");

    if (!key) return undefined;

    const user =
      owner ??
      (yield* sql<{ owner_user_id: string }>`SELECT owner_user_id FROM bots WHERE id=${turn.bot_id}`)[0]?.owner_user_id;

    if (!user) return "";

    const [row] = yield* sql<{ id: string; reviewed: boolean }>`SELECT a.id,
      EXISTS(SELECT 1 FROM bot_messages later WHERE ${newerInput(sql)}) AS reviewed ${setupSource(sql)}
      WHERE card.id=${key.slice("connector:".length)} AND card.bot_id=${turn.bot_id}
        AND a.status='connected' AND card.message_key=${prefix}||a.id||':ready:'||a.revision
        AND t.status='completed' AND ${activeBot(sql, user)} AND ${currentSetup(sql, user, "admit")}
        AND EXISTS (SELECT 1 FROM bot_turns original WHERE original.bot_id=b.id AND original.client_request_id=${key}
          AND original.hops=1 AND original.input=${turn.input})
        AND EXISTS (SELECT 1 FROM bot_turns child WHERE child.id=${turn.id} AND child.bot_id=b.id
          AND ${privateContinuationRoute(sql)})`;

    if (!row) return "";

    return row.reviewed ? row.id : undefined;
  });
}

export function connectorRead(tool: ToolSpec, accountId: string) {
  return (
    !!accountId && tool.source === "mcp" && tool.serverId === accountId && tool.readOnly === true && !tool.dangerous
  );
}

export function checkConnectorTool(sql: SqlClient.SqlClient, turn: BotTurn, tool: ToolSpec) {
  return connectorReadScope(sql, turn).pipe(
    Effect.flatMap((scope) =>
      scope === undefined || connectorRead(tool, scope)
        ? Effect.void
        : Effect.fail(new Invalid("Only current read-only checks for the connected account are available.")),
    ),
  );
}

/** The original turn may still have been running at sign-in. Publish the system input only once it finished. */
export function admitConnectorContinuation(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    if (!(yield* continuationKey(sql, turn, "connector:"))) return true;

    if ((yield* connectorReadScope(sql, turn, owner)) === "") {
      yield* sql`UPDATE bot_turns SET status='interrupted',finished_at=${databaseNow(sql)},lease_token=NULL,lease_until=NULL
        WHERE id=${turn.id}`;

      return false;
    }

    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
      VALUES (${Bun.randomUUIDv7()},${turn.bot_id},${turn.id},'input','system',${turn.bot_id},'event','Resuming your request')
      ON CONFLICT(turn_id,message_key) DO NOTHING`;

    return true;
  });
}
