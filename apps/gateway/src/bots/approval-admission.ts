import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { Invalid } from "../store/errors.ts";
import { alwaysAsk } from "./protected-tools.ts";
import type { BotTurn, StoredCall } from "./types.ts";

/** Protected platform tools that enforce their own storage-level approval checks and domain error messages. */
const SELF_GUARDED_PROTECTED_TOOLS = new Set([
  "archive_thread",
  "archive_threads",
  "answer_interaction",
  "create_bot",
  "set_canopy_preference",
  "update_self",
]);

/** Live bot check inside an existing transaction (caller holds the bot row lock). */
export function botHasFullAccess(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return sql`SELECT 1 FROM bots
    WHERE id = ${botId} AND owner_user_id = ${owner}
      AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL
      AND configuration ->> 'approvalPolicy' = 'full_access'`.pipe(Effect.map((rows) => rows.length > 0));
}

/** Live bot check after `fenced(turn)` has verified ownership and locked the bot row. */
export function botFullAccessTurn(sql: SqlClient.SqlClient, botId: string) {
  return sql`SELECT 1 FROM bots
    WHERE id = ${botId} AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL
      AND configuration ->> 'approvalPolicy' = 'full_access'`.pipe(Effect.map((rows) => rows.length > 0));
}

/**
 * Checks approval admission for a call that requires an explicit owner card unless the live bot is in full access.
 * An existing approval row always governs the call so denied, expired, or pending cards cannot be bypassed.
 */
export function requireDirectApprovalOrFullAccess(
  sql: SqlClient.SqlClient,
  turn: Pick<BotTurn, "id" | "bot_id">,
  callId: string,
  message = "This action needs approval. Request it again for a new decision.",
) {
  return Effect.gen(function* () {
    const [card] = yield* sql<{
      approved: boolean | number;
    }>`SELECT turn_id = ${turn.id} AND bot_id = ${turn.bot_id}
        AND kind = 'approval' AND status = 'approved'
        AND answered_at IS NOT NULL AND allowed_by_rule IS NULL AS approved
      FROM bot_approvals WHERE id = ${callId}`;

    const allowed = card ? Boolean(card.approved) : yield* botFullAccessTurn(sql, turn.bot_id);

    if (!allowed) return yield* Effect.fail(new Invalid(message));
  });
}

/**
 * Checks approval admission under the bot lock: an existing approval card always governs its call,
 * while a fresh call without a card may bypass protected approval only while the live bot is in full access.
 */
export function requireProtectedApproval(sql: SqlClient.SqlClient, turn: BotTurn, saved: StoredCall) {
  const isProtectedPlatform =
    saved.tool.source === "platform" &&
    alwaysAsk(saved.tool, saved.arguments) &&
    !SELF_GUARDED_PROTECTED_TOOLS.has(saved.tool.name);

  const isDirectSlack = saved.tool.source === "mcp" && saved.tool.remoteName === SLACK_POST_ACTION;

  if (!isProtectedPlatform && !isDirectSlack) return Effect.void;

  if (isProtectedPlatform) return requireDirectApprovalOrFullAccess(sql, turn, saved.id);

  return Effect.gen(function* () {
    const [card] = yield* sql<{
      approved: boolean | number;
    }>`SELECT turn_id = ${turn.id} AND bot_id = ${turn.bot_id}
        AND kind = 'approval' AND status = 'approved' AS approved
      FROM bot_approvals WHERE id = ${saved.id}`;

    const allowed = card ? Boolean(card.approved) : yield* botFullAccessTurn(sql, turn.bot_id);

    if (!allowed)
      return yield* Effect.fail(new Invalid("This action needs approval. Request it again for a new decision."));
  });
}
