import { Effect } from "effect";
import { isSqlite } from "../store/storage-sql.ts";
import type { BotTurn } from "./types.ts";
import type { SqlClient, Statement } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";

export type ContinuationTurn = Pick<BotTurn, "id" | "bot_id" | "hops" | "client_request_id" | "input">;

export type PendingRequest = {
  id: string;
  kind: "connector" | "vault";
  target: string;
  operation: string;
  task: string;
  message_id: string;
};

export function newerInput(sql: SqlClient.SqlClient) {
  return sql`later.bot_id=m.bot_id AND later.seq>m.seq AND later.sender_id='user'
    AND later.kind='message' AND later.recipient_id=CAST(m.bot_id AS TEXT) AND later.exchange_id IS NULL`;
}

// Only the message under review can bridge a gap. A steer has its own sequence
// but no independent input receipt. A failed/interrupted review is never evidence.
function reviewed(sql: SqlClient.SqlClient, id: Statement.Fragment, queued: boolean) {
  const receipt = sql`review.turn_id=later.turn_id AND review.status='completed'
    AND review.tool->>'source'='platform' AND review.tool->>'name'='review_pending_requests'
    AND review.result->>'id'=CAST(${id} AS TEXT)`;

  return sql`EXISTS (SELECT 1 FROM bot_turns follow
    WHERE follow.id=later.turn_id AND follow.bot_id=m.bot_id AND later.message_key='input'
      AND later.text=follow.input AND follow.hops=0 AND follow.steer_target_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM bot_tool_calls call JOIN bot_approvals edit ON edit.id=call.id
        WHERE call.turn_id=follow.id AND edit.status='discarded' AND edit.answer<>'')
      AND EXISTS (SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
        WHERE t.id=follow.id AND m.id=later.id AND ${ownerBotInput(sql)}
          AND CAST(m.quotes AS TEXT)='[]' AND CAST(m.attachments AS TEXT)='[]')
      AND NOT EXISTS (SELECT 1 FROM bot_tool_calls review WHERE ${receipt} AND review.result->>'decision'='cancel')
      AND ((follow.status='completed' AND EXISTS (SELECT 1 FROM bot_tool_calls review
        WHERE ${receipt} AND review.arguments->>'id'=CAST(${id} AS TEXT)
          AND review.arguments->>'decision'='unrelated' AND review.result->>'decision'='unrelated'
          AND review.result->>'revision'=md5(m.id||md5(m.text)||later.id||md5(later.text))))
        ${queued ? sql`OR follow.status IN ('queued','running','waiting')` : sql``}))`;
}

// 'queue' permits a login racing a new owner turn to wait behind its reviewer.
// Admission and execution always require the entire chain, even after restart.
export function currentRequest(
  sql: SqlClient.SqlClient,
  kind: PendingRequest["kind"],
  mode: "queue" | "review" | "admit" = "admit",
) {
  const vault = kind === "vault";
  const accepts = reviewed(sql, vault ? sql`r.id` : sql`card.id`, mode === "queue");

  return sql`${ownerBotInput(sql)} AND m.text=t.input AND t.steer_target_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM bot_tool_calls call JOIN bot_approvals edit ON edit.id=call.id
      WHERE call.turn_id=t.id AND edit.status='discarded' AND edit.answer<>'')
    AND NOT EXISTS (SELECT 1 FROM bot_messages stopped WHERE stopped.bot_id=m.bot_id AND stopped.seq>m.seq
      AND stopped.sender_id='self' AND stopped.message_key='stopped')
    AND NOT EXISTS (SELECT 1 FROM bot_messages later WHERE ${newerInput(sql)}
      ${mode === "review" ? sql`AND later.seq<reviewer.seq` : sql``}
      AND (${vault ? sql`r.operation='payment' OR` : sql``} NOT ${accepts}))`;
}

export function reviewSource(sql: SqlClient.SqlClient, turnId: string) {
  return sql`JOIN bot_messages reviewer ON reviewer.turn_id=${turnId}
    AND reviewer.message_key='input' AND reviewer.bot_id=b.id AND reviewer.seq>m.seq`;
}

// An explicit harness retry moves its system receipt to the replacement turn.
export function retryOrigin(
  sql: SqlClient.SqlClient,
  request: Statement.Fragment,
  bot: Statement.Fragment,
  prefix: string,
) {
  return sql`WITH RECURSIVE attempts(key) AS (
    SELECT ${request} UNION SELECT old.client_request_id FROM attempts a
      JOIN bot_turns old ON old.id=substr(a.key,7) AND a.key='retry:'||old.id
      WHERE old.bot_id=${bot} AND old.hops=1 AND old.status='failed'
    ) SELECT key FROM attempts WHERE key GLOB ${prefix + "*"}`;
}

export function continuationKey(sql: SqlClient.SqlClient, turn: ContinuationTurn, prefix: "vault:" | "connector:") {
  if (turn.hops !== 1 || (prefix === "vault:" && !isSqlite(sql))) return Effect.succeed(undefined);

  if (turn.client_request_id.startsWith(prefix)) return Effect.succeed(turn.client_request_id);

  if (!turn.client_request_id.startsWith("retry:") || !isSqlite(sql)) return Effect.succeed(undefined);

  return sql<{ key: string }>`${retryOrigin(sql, sql`${turn.client_request_id}`, sql`${turn.bot_id}`, prefix)}`.pipe(
    Effect.map(([row]) => row?.key),
  );
}
