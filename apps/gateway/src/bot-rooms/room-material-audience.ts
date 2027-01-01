import type { SqlClient, Statement } from "effect/sql";
import { botThreadConnection } from "../store/module-access.ts";
import { textSet } from "../bots/storage.ts";
import { availableConnector } from "../github/installed-repositories.ts";
import { linkedMessengerActive } from "../messengers/linked-account.ts";
import { SLACK_POST_ACTION, SLACK_EDIT_ACTION } from "../connectors/slack-post-action.ts";

export interface RoomAudience {
  owner: string;
  room: string;
  epoch: number;
  projects: readonly string[] | undefined;
  files: boolean;
}

/** Project-bound sources must still be visible to everyone who can receive the material or a derived report. */
export function roomProjectGrant(sql: SqlClient.SqlClient, target: RoomAudience, project: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM projects p WHERE p.id=${project} AND p.owner_user_id=${target.owner}
    AND p.kind='project' AND NOT p.config_deleted AND p.archived_at IS NULL AND ${botThreadConnection(sql, target.owner)}
    AND ${target.projects ? sql`p.id IN (${textSet(sql, target.projects)})` : sql`true`})`;
}

/** A grant to one bot never admits a connector artifact for other members. */
export function roomConnectorGrant(sql: SqlClient.SqlClient, target: RoomAudience, account: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM connector_accounts a WHERE a.id=${account} AND a.owner_user_id=${target.owner}
    AND a.status='connected' AND ${availableConnector(sql, target.owner, "a")} AND (a.all_bots OR NOT EXISTS(
    SELECT 1 FROM bot_room_members m WHERE m.room_id=${target.room} AND m.epoch=${target.epoch}
    AND NOT EXISTS(SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=m.bot_id))))`;
}

/** Only an explicitly routed channel is common to the room. One bot's direct message has no group route. */
function roomChannelGrant(
  sql: SqlClient.SqlClient,
  target: RoomAudience,
  account: Statement.Fragment,
  channel: Statement.Fragment,
  sourceAuthors: boolean,
) {
  return sql`EXISTS (SELECT 1 FROM messenger_accounts a WHERE a.id=${account} AND a.owner_user_id=${target.owner}
    AND a.enabled AND a.deleted_at IS NULL AND ${linkedMessengerActive(sql)}
    AND NOT EXISTS (SELECT 1 FROM bot_room_members m WHERE m.room_id=${target.room} AND m.epoch=${target.epoch}
      AND NOT EXISTS (SELECT 1 FROM bot_channel_routes peer WHERE peer.bot_id=m.bot_id AND peer.account_id=a.id
        AND peer.owner_user_id=a.owner_user_id AND peer.deleted_at IS NULL
        AND ${channel} IN (SELECT value FROM json_each(peer.channel_ids)) AND ${
          sourceAuthors
            ? sql`NOT EXISTS (
          SELECT 1 FROM bot_channel_inputs i JOIN bot_channel_messages msg ON msg.input_id=i.id AND msg.conversation_id=i.conversation_id
          WHERE i.turn_id=t.id AND i.status='applied' AND msg.author_id NOT IN (SELECT value FROM json_each(peer.user_ids)))`
            : sql`true`
        })))`;
}

export function roomTurnOrigin(sql: SqlClient.SqlClient, target: RoomAudience) {
  // A callback can have several ancestor turns with distinct projects, file grants or routed authors.
  // Until all of those audiences can be compared, only direct inputs qualify for owner publication.
  return sql`t.hops=0 AND (t.conversation_id IS NULL OR EXISTS (SELECT 1 FROM bot_channel_conversations conv
    JOIN bot_channel_routes origin ON origin.id=conv.route_id WHERE conv.id=t.conversation_id AND NOT conv.direct
    AND ${roomChannelGrant(sql, target, sql`origin.account_id`, sql`conv.channel_id`, true)}))`;
}

export function roomReceiptAudience(sql: SqlClient.SqlClient, target: RoomAudience) {
  return sql`${roomTurnOrigin(sql, target)}
    AND (c.tool->>'source' IS NOT 'mcp' OR ${roomConnectorGrant(sql, target, sql`c.tool->>'serverId'`)})
    AND (coalesce(c.tool->>'remoteName','') NOT IN (${SLACK_POST_ACTION},${SLACK_EDIT_ACTION}) OR EXISTS (SELECT 1 FROM messenger_accounts ma
      WHERE ma.connector_account_id=c.tool->>'serverId' AND ${roomChannelGrant(sql, target, sql`ma.id`, sql`c.arguments->>'channel'`, false)}))
    AND (coalesce(c.tool->>'name','') NOT IN ('post_slack_message','post_telegram_message','post_discord_message',
        'edit_slack_message','edit_telegram_message','edit_discord_message')
      OR ${roomChannelGrant(sql, target, sql`c.arguments->>'account_id'`, sql`c.arguments->>'channel'`, false)})
    AND (coalesce(c.tool->>'name','') NOT IN ('send_attachment','read_attachment') OR ${target.files})
    AND (c.tool->>'name' IS NOT 'start_thread' OR ${roomProjectGrant(sql, target, sql`lower(c.arguments->>'project_id')`)}
      OR EXISTS(SELECT 1 FROM bot_thread_watches w JOIN threads th ON th.id=w.target_thread_id WHERE w.call_id=c.id AND ${roomProjectGrant(sql, target, sql`th.project_id`)}))
    AND NOT EXISTS(SELECT 1 FROM bot_thread_watches w JOIN threads th ON th.id=w.target_thread_id
      WHERE w.call_id=c.id AND NOT ${roomProjectGrant(sql, target, sql`th.project_id`)})`;
}
