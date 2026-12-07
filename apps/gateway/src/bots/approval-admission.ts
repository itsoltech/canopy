import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { SLACK_SUBSCRIPTION_POST_TOOL } from "../messengers/direct-slack-post.ts";
import { DISCORD_SUBSCRIPTION_POST_TOOL } from "../messengers/discord-text.ts";
import { TELEGRAM_SUBSCRIPTION_POST_TOOL } from "../messengers/telegram-text.ts";
import { Invalid } from "../store/errors.ts";
import { alwaysAsk } from "./approval-rules.ts";
import type { BotTurn, StoredCall } from "./types.ts";

const SUBSCRIPTION_POST_TOOLS = new Set([
  SLACK_SUBSCRIPTION_POST_TOOL,
  TELEGRAM_SUBSCRIPTION_POST_TOOL,
  DISCORD_SUBSCRIPTION_POST_TOOL,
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
    saved.tool.name !== "archive_thread" &&
    saved.tool.name !== "answer_interaction";

  const isDirectSlack = saved.tool.source === "mcp" && saved.tool.remoteName === SLACK_POST_ACTION;
  const isSubscriptionPost = saved.tool.source === "platform" && SUBSCRIPTION_POST_TOOLS.has(saved.tool.name);

  if (!isProtectedPlatform && !isDirectSlack && !isSubscriptionPost) return Effect.void;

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
