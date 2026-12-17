import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { MAX_REPLY_RETRY_MINUTES, messengerLabel, PLAN_SLACK_REPLY_RETRY, type MessengerProvider } from "./provider.ts";
import { privateMessengerNotice } from "./store-notify.ts";

const channelAccess = new Set(["not_in_channel", "no_permission", "restricted_action"]);

function refusalAdvice(provider: MessengerProvider, code: string) {
  if (provider === "slack") {
    if (channelAccess.has(code)) return "Check the Slack app’s access to this channel.";

    if (code === "message_size_limit" || code === "msg_too_long") return "Shorten the message and try again.";

    if (code === "access_denied") return "Check the Slack account’s access and reconnect it if needed.";

    if (code === "missing_scope") return "Check the Slack app’s permissions and reinstall it in the workspace.";

    if (code === "is_archived") return "Unarchive the Slack channel before trying again.";

    if (code === "thread_not_found") return "Check that the Slack thread still exists.";

    if (code === "invalid_blocks" || code === "invalid_blocks_format") return "Use plain text and try again.";
  }

  return "Check channel permissions and message limits before trying again.";
}

/** Only a completed platform call on the original turn can opt its automatic reply into a retry.
 * The unique private notice consumes the plan in the same transaction, including across restarts. */
function retryDelay(sql: SqlClient.SqlClient, turnId: string, botId: string, noticeId: string) {
  return sql<{ minutes: string }>`SELECT result->>'retry_if_access_denied_minutes' AS minutes
    FROM bot_tool_calls WHERE turn_id=${turnId} AND status='completed'
      AND tool->>'source'='platform' AND tool->>'name'=${PLAN_SLACK_REPLY_RETRY}
      AND result->>'retry_if_access_denied_minutes' IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM bot_turns WHERE bot_id=${botId} AND client_request_id=${noticeId})
    ORDER BY id DESC LIMIT 1`.pipe(
    Effect.map(([row]) => {
      const minutes = Number(row?.minutes);

      return Number.isSafeInteger(minutes) && minutes > 0 && minutes <= MAX_REPLY_RETRY_MINUTES ? minutes : undefined;
    }),
  );
}

/** Called only after fenced settlement or recovery, with the bot and outbox row locked. */
export function deliveryNotice(
  sql: SqlClient.SqlClient,
  id: string,
  refusal?: { code: string | undefined; now: Date },
) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      bot_id: string;
      turn_id: string;
      name: string;
      channel_id: string;
      provider: MessengerProvider;
    }>`SELECT r.bot_id,o.turn_id,a.name,o.channel_id,a.provider
      FROM messenger_outbound o JOIN messenger_accounts a ON a.id=o.account_id
      JOIN bot_channel_conversations c ON c.id=o.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
      JOIN bots b ON b.id=r.bot_id WHERE o.id=${id} AND b.deleted_at IS NULL`;

    if (!row) return;

    const target = `“${row.name}” (${row.channel_id})`;
    const code = refusal?.code ?? "";

    if (refusal && row.provider === "slack" && channelAccess.has(code)) {
      const notice = `messenger-retry:${id}`;
      const minutes = yield* retryDelay(sql, row.turn_id, row.bot_id, notice);

      if (minutes) {
        const due = new Date(refusal.now.getTime() + minutes * 60_000);
        yield* sql`UPDATE messenger_outbound SET status='pending',available_at=${due},lease_token=NULL WHERE id=${id}`;
        yield* privateMessengerNotice(
          sql,
          row.bot_id,
          notice,
          `Slack denied access in ${target}. Canopy retries once in ${minutes} min. Check the app’s channel permissions.`,
        );

        return;
      }
    }

    const text = refusal
      ? `Canopy couldn’t send the reply in ${target}. ${refusalAdvice(row.provider, code)}`
      : `Canopy couldn’t confirm delivery in ${target}. Check ${messengerLabel(row.provider)} before resending.`;

    yield* privateMessengerNotice(sql, row.bot_id, `messenger-delivery:${id}`, text);
  });
}
