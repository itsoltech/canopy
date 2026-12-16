import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import type { JsonObject } from "@canopy/domain";
import {
  currentRequest,
  reviewSource,
  retryOrigin,
  continuationKey,
  type ContinuationTurn,
  type PendingRequest,
} from "./pending-source.ts";
import { isUuid } from "../store/uuid.ts";
import { privateBotRun, vaultReceipt, privateContinuationRoute } from "../messengers/private-bot-run.ts";
import { Invalid } from "../store/errors.ts";
import { ownerModule } from "../store/module-access.ts";
import { databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import type { BotTurn, ToolSpec } from "./types.ts";

const prefix = "vault:";

function currentSource(sql: SqlClient.SqlClient, owner: string, botId: string, requestId?: string, reviewId?: string) {
  return sql`${vaultReceipt(sql)} JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='input'
    ${reviewId ? reviewSource(sql, reviewId) : sql``}
    WHERE r.owner_user_id=${owner} AND r.bot_id=${botId}
      AND (r.operation NOT IN ('login','billing','shipping') OR r.details->>'requestedWorkerId' IS NULL OR r.details->>'requestedWorkerId'=coalesce(b.configuration->>'workerId',''))
      ${requestId !== undefined ? sql`AND r.id=${requestId}` : sql``}
      AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL AND ${ownerModule(sql, owner, "bots")}
      AND r.created_at BETWEEN ${secondsFromNow(sql, -30 * 60)} AND ${databaseNow(sql)}
      AND t.status IN ('running','waiting','queued','completed')
      AND ${currentRequest(sql, "vault", reviewId ? "review" : "admit")}
      AND NOT EXISTS (SELECT 1 FROM personal_vault_requests newer
        JOIN bot_messages replacement ON replacement.turn_id=newer.turn_id AND replacement.bot_id=b.id
          AND replacement.message_key='activity:vault:'||newer.id AND replacement.seq>card.seq
        WHERE newer.bot_id=b.id AND newer.owner_user_id=r.owner_user_id AND newer.operation=r.operation
          AND newer.origin=r.origin AND newer.turn_id<>r.turn_id)`;
}

export function pendingVault(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return sql<PendingRequest>`SELECT DISTINCT r.id,'vault' AS kind,r.origin AS target,r.operation,
    m.id AS message_id,m.text AS task ${currentSource(sql, owner, turn.bot_id, undefined, turn.id)}
    AND r.status='pending' AND r.operation<>'payment' AND t.status='completed'`;
}

/** The owner decision checks its own status transition under the same SQLite write lock. */
export function vaultCurrent(sql: SqlClient.SqlClient, owner: string, botId: string, requestId: string) {
  return sql`SELECT 1 ${currentSource(sql, owner, botId, requestId)}`.pipe(Effect.map((rows) => rows.length > 0));
}

interface Decision {
  id: string;
  turn_id: string;
  message_id: string;
  origin: string;
  task: string;
  operation: string;
  receipt: number;
  worker: string | null;
  status: "reported" | "granted" | "declined";
}

// Compare the approved scope in storage. Never project entry data, checkout details or tool arguments.
function decision(sql: SqlClient.SqlClient, owner: string, botId: string, requestId: string, claimId?: string) {
  const claim = claimId
    ? sql`AND t.status='completed' AND EXISTS (SELECT 1 FROM bot_turns child
        WHERE child.id=${claimId} AND child.bot_id=b.id AND ${privateContinuationRoute(sql)})`
    : sql``;

  return sql<Decision>`SELECT r.id,r.turn_id,m.id AS message_id,r.status,r.origin,m.text AS task,r.operation, r.details->>'receiptAccountId' IS NOT NULL AS receipt,
    CASE WHEN r.status='granted' AND r.operation IN ('login','shipping','billing') AND r.details->>'browserWorkerId' IS NOT NULL
      AND r.details->>'browserWorkerId'=b.configuration->>'workerId' AND coalesce(b.configuration->>'webAccess',1)<>0
      AND (r.operation<>'login' OR r.fields='["password","username"]') THEN r.details->>'browserWorkerId' END AS worker
    ${currentSource(sql, owner, botId, requestId)} ${claim}
    AND (r.status='declined' OR (r.status='reported' AND c.tool->>'name'='request_payment')
      OR (r.status='granted' AND c.tool->>'name'='request_vault_access' AND EXISTS (
        SELECT 1 FROM personal_vault_grants g JOIN personal_vault_entries e
          ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
        WHERE g.id=r.id AND g.owner_user_id=r.owner_user_id AND g.bot_id=r.bot_id
          AND e.origin=r.origin AND e.kind=r.operation AND g.operation=r.operation AND g.fields=r.fields
          AND NOT EXISTS (SELECT value FROM json_each(g.fields) EXCEPT SELECT value FROM json_each(e.fields)))))`.pipe(
    Effect.map(([row]) => row),
  );
}

function decisionInput(row: Decision) {
  const outcome = {
    granted: `The owner granted permission only. Use only grant ${row.id}. No sign-in, form submission or other action has been performed.`,
    reported:
      "The owner reports paying externally. The bank has not verified this report. Do not claim payment succeeded.",
    declined: "The owner declined. Skip this step and do not request it again.",
  };

  return [
    `Vault request ${row.id} for owner message ${row.message_id} (turn ${row.turn_id}).`,
    outcome[row.status],
    ...(row.status === "reported" && row.receipt
      ? [
          `Call verify_payment once with request_id=${row.id}. Only the service can verify this payment. Do not retry payment.`,
        ]
      : []),
    "Check the latest instructions and stay within that request. Never initiate or retry a payment or repeat an action.",
    ...(row.worker
      ? [
          `Original owner task (historical input): ${JSON.stringify(row.task)}.`,
          `If the owner requested a task that needs this ${row.operation} grant, match an available workspace and instance on the authorized worker. Prefer No project when the owner did not specify a project. Use start_thread once with required_agent_tool=browser, provider=codex, a model, worker_id=${row.worker} and vault_grant_id=${row.id} for ${row.origin}. Use default permissions, text only and no attachments. Permission alone is not a request to act. For a profile, use agent_browser_vault_fill and let the owner review and submit. Otherwise use only read-only checks.`,
        ]
      : ["Use only an available read-only integration to check current status."]),
    "Report uncertainty and hand any remaining private step to the owner. Never ask for private values in chat.",
  ].join(" ");
}

/** Called inside the decision transaction. Replays cannot enqueue another turn for this request. */
export function resumeVaultRequest(sql: SqlClient.SqlClient, owner: string, botId: string, requestId: string) {
  return Effect.gen(function* () {
    const row = yield* decision(sql, owner, botId, requestId);

    if (!row) return;

    const inserted = yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,hops)
      VALUES (${Bun.randomUUIDv7()},${botId},${prefix + row.id},${decisionInput(row)},1)
      ON CONFLICT(bot_id,client_request_id) DO NOTHING RETURNING id`;

    if (inserted.length)
      yield* sql`UPDATE bots SET revision=revision+1,updated_at=${databaseNow(sql)} WHERE id=${botId} AND owner_user_id=${owner}`;
  });
}

// A private system receipt can continue the owner's native transcript. It never becomes a
// user input or an eligible source of messenger history. Match both the route and the receipt.
export function vaultSessionTurn(sql: SqlClient.SqlClient) {
  if (!isSqlite(sql)) return sql`false`;

  return sql`CASE WHEN t.hops=1 AND t.conversation_id IS NULL AND (t.client_request_id GLOB 'vault:*'
    OR (t.client_request_id GLOB 'retry:*' AND EXISTS (${retryOrigin(sql, sql`t.client_request_id`, sql`t.bot_id`, prefix)})))
    THEN ${privateBotRun(sql)} ELSE false END`;
}

// Distinguish an ordinary turn (undefined) from a stale continuation (null).
export function vaultDecision(sql: SqlClient.SqlClient, owner: string, turn: ContinuationTurn) {
  return Effect.gen(function* () {
    const key = yield* continuationKey(sql, turn, prefix);

    if (!key) return undefined;
    const row = yield* decision(sql, owner, turn.bot_id, key.slice(prefix.length), turn.id);

    return row && key === prefix + row.id && turn.input === decisionInput(row) ? row : null;
  });
}

// A system turn may use only the grant just approved, even if the same bot has other standing grants.
export function vaultReadScope(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return vaultDecision(sql, owner, turn).pipe(
    Effect.map((row) => (row === undefined ? undefined : row?.status === "granted" ? row.id : "")),
  );
}

function loginScope(row: Decision | null | undefined) {
  if (!row?.worker || !isUuid(row.worker)) return undefined;

  return { id: row.id, origin: row.origin, workerId: row.worker };
}

export function vaultLoginScope(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return vaultDecision(sql, owner, turn).pipe(Effect.map(loginScope));
}

const vaultLoginReads = new Set(["list_projects", "list_models", "list_workers", "list_provider_instances"]);

export function vaultDecisionTool(row: Decision, tool: ToolSpec) {
  if (tool.source !== "platform") return false;
  const login = loginScope(row);

  if (row.status === "reported" && row.receipt)
    return tool.name === "verify_payment" && tool.readOnly === true && !tool.dangerous;

  if (tool.name === "verify_payment") return false;

  if (tool.name === "start_thread") return !!login;

  return (
    tool.readOnly === true &&
    !tool.dangerous &&
    (["list_vault_grants", "read_site_stats"].includes(tool.name) || (!!login && vaultLoginReads.has(tool.name)))
  );
}

const browserArguments = new Set([
  "vault_grant_id",
  "attachment_ids",
  "project_id",
  "workspace_id",
  "worker_id",
  "required_agent_tool",
  "provider",
  "provider_instance",
  "model",
  "prompt",
  "title",
  "effort",
  "workspace_mode",
]);

function permitBrowserLogin(
  sql: SqlClient.SqlClient,
  scope: NonNullable<ReturnType<typeof loginScope>>,
  turn: BotTurn,
  args: JsonObject,
  callKey: string,
) {
  return Effect.gen(function* () {
    const model = args["model"];
    const files = args["attachment_ids"];

    if (
      scope.id !== args["vault_grant_id"] ||
      scope.workerId !== args["worker_id"] ||
      args["required_agent_tool"] !== "browser" ||
      args["provider"] !== "codex" ||
      !Predicate.isString(model) ||
      !model.trim() ||
      (files !== undefined && (!Array.isArray(files) || files.length !== 0)) ||
      (args["workspace_mode"] !== undefined && args["workspace_mode"] !== "default") ||
      Object.keys(args).some((key) => !browserArguments.has(key))
    )
      return false;

    // Reserve the one start at planning time, across retries as well. A replay
    // of this exact call still uses its existing durable result.
    const others = yield* sql`SELECT 1 FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
      WHERE t.bot_id=${turn.bot_id} AND t.hops=1 AND c.tool->>'source'='platform'
        AND c.tool->>'name'='start_thread' AND c.arguments->>'vault_grant_id'=${scope.id}
        AND (c.turn_id<>${turn.id} OR c.call_key<>${callKey}) LIMIT 1`;

    return !others.length;
  });
}

export function checkVaultTool(
  sql: SqlClient.SqlClient,
  turn: BotTurn,
  tool: ToolSpec,
  args: JsonObject,
  callKey: string,
) {
  return Effect.gen(function* () {
    if (turn.hops !== 1 || !/^(?:vault|retry):/.test(turn.client_request_id)) return;

    const [bot] = yield* sql<{ owner_user_id: string }>`SELECT owner_user_id FROM bots WHERE id=${turn.bot_id}`;
    const row = bot ? yield* vaultDecision(sql, bot.owner_user_id, turn) : null;

    if (row === undefined) return;

    if (row && vaultDecisionTool(row, tool)) {
      if (tool.name === "verify_payment" && args["request_id"] !== row.id)
        return yield* Effect.fail(new Invalid("Check the payment request."));

      if (tool.name !== "start_thread") return;
      const login = loginScope(row);

      if (login && (yield* permitBrowserLogin(sql, login, turn, args, callKey))) return;
    }

    return yield* Effect.fail(new Invalid("This action is outside the current vault decision."));
  });
}

export function admitVaultContinuation(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    const row = yield* vaultDecision(sql, owner, turn);

    if (row === undefined) return true;

    if (!row) {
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
