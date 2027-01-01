import type { SqlClient } from "effect/sql";

export const THEME_PROPOSAL_EVENT = "theme-proposal";
export const CONNECTOR_SETUP_EVENT = "connector-setup";

/** Keep user-chosen source names on one line in activity labels. */
export const activityLabel = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();

/** Owner-facing timeline metadata. The reserved sender keeps these rows out of model history and notifications. */
export function botActivityEvent(sql: SqlClient.SqlClient, botId: string, turnId: string, key: string, text: string) {
  return sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text)
    VALUES (${Bun.randomUUIDv7()}, ${botId}, ${turnId}, ${`activity:${key}`}, 'activity', 'user', 'event', ${activityLabel(text)})
    ON CONFLICT(turn_id, message_key) DO NOTHING`;
}
