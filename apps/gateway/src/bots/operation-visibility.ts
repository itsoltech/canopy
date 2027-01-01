import type { SqlClient } from "effect/sql";
import { availableConnector } from "../github/installed-repositories.ts";
import { linkedMessengerActive } from "../messengers/linked-account.ts";
import { outsideRunGrant } from "../messengers/watch-return-grant.ts";
import { trustedBotRun } from "../messengers/trusted-bot-run.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { SLACK_POST_ACTION, SLACK_EDIT_ACTION } from "../connectors/slack-post-action.ts";
import { availableBotFile } from "./file-access.ts";
import { canReportBotTurn } from "./report-origin.ts";
import { resetConversationScope, resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import { isSqlite, textSet } from "./storage.ts";
import type { BotTurn } from "./types.ts";

export type OperationTurn = Pick<BotTurn, "id" | "bot_id">;

/** Each local callback in the chain still needs an accessible delegated project.
 * A remote home cannot attest current thread visibility to this local SQL snapshot. */
export function accessibleDelegation(sql: SqlClient.SqlClient, owner: string, projects: readonly string[] | undefined) {
  const grant = projectGrant(sql, owner, projects);

  return sql`EXISTS (SELECT 1 FROM bot_thread_watches watch JOIN threads th ON th.id=watch.target_thread_id
    WHERE watch.call_id=call.id AND watch.bot_id=parent.bot_id AND ${grant}
      AND (th.memory_audience='' AND (parent.conversation_id IS NULL OR ${outsideRunGrant(sql, sql`parent.bot_id`)})
        OR th.memory_audience='conversation:' || parent.bot_id || ':' || parent.conversation_id
        OR th.memory_audience='turn:' || parent.bot_id || ':' || parent.id))`;
}

function projectGrant(sql: SqlClient.SqlClient, owner: string, projects: readonly string[] | undefined) {
  if (projects?.length === 0) return sql`false`;

  return sql`th.owner_user_id=${owner} AND th.deleted_at IS NULL AND th.archived_at IS NULL AND th.moved_to IS NULL
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id=th.project_id AND p.owner_user_id=th.owner_user_id AND p.archived_at IS NULL)
    AND ${botThreadConnection(sql, owner)}
    AND ${projects ? sql`(th.project_id || '') IN (${textSet(sql, projects)})` : sql`true`}`;
}

/** Resolve the caller once, independently of the joins for each candidate receipt. */
export function operationReader(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: OperationTurn,
  projects: readonly string[] | undefined,
  ownerAccess: boolean,
) {
  const local = accessibleDelegation(sql, owner, projects);

  return sql`SELECT 1 FROM bot_turns t WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND (t.hops=0 OR
    CASE WHEN t.conversation_id IS NULL OR ${ownerAccess} THEN ${trustedBotRun(sql, local)} ELSE ${sharedBotTurn(sql, local)} END)`;
}

/** Receipts from an external destination are visible there and to the owner, while the origin still admits them. */
export function operationTurns(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: OperationTurn,
  projects: readonly string[] | undefined,
  turnId?: string,
  ownerAccess = false,
) {
  const local = accessibleDelegation(sql, owner, projects);
  const destination = ownerAccess ? sql`NULL` : sql`head.conversation_id`;

  return sql`SELECT t.id,t.bot_id,t.conversation_id,t.created_at,t.finished_at,${destination} AS destination,
      CASE WHEN head.hops>0 THEN head.client_request_id END AS callback_request
    FROM bot_turns head JOIN bots b ON b.id=head.bot_id AND b.owner_user_id=${owner}
    JOIN bot_turns t ON t.bot_id=b.id JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='input'
    WHERE t.id IN (SELECT turn_id FROM candidates)
      AND head.id=${turn.id} AND head.bot_id=${turn.bot_id} AND (${destination} IS NULL OR t.conversation_id=head.conversation_id)
      AND (t.id=head.id OR ((t.created_at,t.id)<(head.created_at,head.id) AND t.status IN ('completed','interrupted','failed')
        AND NOT EXISTS (SELECT 1 FROM bot_messages live WHERE live.bot_id=head.bot_id AND live.turn_id=head.id
          AND live.message_key='input' AND live.seq<=m.seq)))
      AND ${turnId ? sql`t.id=${turnId}` : sql`true`}
      AND ${resetConversationScope(sql, destination)}
      AND (t.conversation_id IS NOT NULL OR ${resetPrivateMessageFloor(sql, turn.bot_id)})
      AND ${sharedBotTurn(sql, local)}`;
}

export function visibleConnector(sql: SqlClient.SqlClient, owner: string) {
  const catalog = isSqlite(sql) ? sql`json_each(a.tools) entry` : sql`jsonb_array_elements(a.tools) entry(value)`;

  return sql`EXISTS (SELECT 1 FROM connector_accounts a WHERE (a.id || '')=c.tool->>'serverId'
    AND CAST(a.revision AS TEXT)=c.tool->>'connectorAccessRevision'
    AND a.owner_user_id=${owner} AND a.status='connected' AND ${availableConnector(sql, owner, "a")}
    AND (a.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=t.bot_id))
    AND (EXISTS (SELECT 1 FROM ${catalog} WHERE entry.value->>'name'=c.tool->>'name'
      AND entry.value->>'remoteName'=c.tool->>'remoteName')
      OR (c.tool->>'remoteName' IN (${SLACK_POST_ACTION},${SLACK_EDIT_ACTION}) AND a.connector_type='slack' AND t.destination IS NULL
        AND EXISTS (SELECT 1 FROM messenger_accounts a WHERE (a.connector_account_id || '')=c.tool->>'serverId'
          AND a.owner_user_id=${owner} AND a.enabled AND a.deleted_at IS NULL AND ${linkedMessengerActive(sql)}))
      OR (a.connector_type='github_repository' AND EXISTS (SELECT 1 FROM github_accounts g
        WHERE g.id=a.github_account_id AND g.owner_user_id=a.owner_user_id
          AND c.tool->>'repositoryAccessRevision'=a.revision || '/' || g.revision))))`;
}

/** Before a local start has a watch, its approval belongs to the project and workspace requested. */
export function visibleStartApproval(sql: SqlClient.SqlClient, owner: string, projects: readonly string[] | undefined) {
  if (projects?.length === 0) return sql`false`;

  return sql`c.tool->>'name'='start_thread' AND approval.id IS NOT NULL AND w.call_id IS NULL
    AND (approval.status<>'approved' OR c.status='pending')
    AND c.arguments->>'parent_thread_id' IS NULL AND ${botThreadConnection(sql, owner)}
    AND EXISTS (SELECT 1 FROM project_workspaces workspace JOIN projects p ON p.id=workspace.project_id
      WHERE p.owner_user_id=${owner} AND p.archived_at IS NULL AND workspace.archived_at IS NULL
        AND (p.id || '')=lower(c.arguments->>'project_id')
        AND (workspace.id || '')=lower(c.arguments->>'workspace_id')
        AND ${projects ? sql`(p.id || '') IN (${textSet(sql, projects)})` : sql`true`})`;
}

export function visibleDelegation(sql: SqlClient.SqlClient, owner: string, projects: readonly string[] | undefined) {
  return sql`w.call_id IS NOT NULL AND ${projectGrant(sql, owner, projects)}
    AND (th.memory_audience='' AND t.destination IS NULL OR th.memory_audience='conversation:' || t.bot_id || ':' || t.conversation_id)
    AND (w.target_turn_id IS NULL OR (u.id IS NOT NULL AND u.rewind_id IS NULL
      AND ${canReportBotTurn(sql, sql`th.id`, sql`u.id`, { requireSingleOrigin: true })}))`;
}

/** Resolve the same published file under its current source grant. Return no file reference or contents. */
export function operationFiles(sql: SqlClient.SqlClient, owner: string, turn: OperationTurn, ownerAccess = false) {
  return sql`SELECT a.id FROM attachments a JOIN bot_turns t ON t.id=a.bot_turn_id AND t.bot_id=a.bot_id
    JOIN bots b ON b.id=t.bot_id JOIN bot_turns current_turn ON current_turn.bot_id=b.id
    WHERE current_turn.id=${turn.id} AND a.bot_id=${turn.bot_id} AND a.owner_user_id=${owner} AND a.thread_id IS NULL
      AND coalesce(CAST(b.configuration->>'files' AS TEXT),'true') NOT IN ('0','false')
      AND (${ownerAccess} OR (t.conversation_id IS NOT DISTINCT FROM current_turn.conversation_id
      AND t.slack_context_epoch IS NOT DISTINCT FROM current_turn.slack_context_epoch))
      AND ${sharedBotTurn(sql)} AND ${availableBotFile(sql, true)}`;
}

/** Source IDs admitted to a post or delegation must still be readable when that receipt is recovered. */
export function forwardingVisible(sql: SqlClient.SqlClient) {
  const ids = sql`c.arguments->'attachment_ids'`;

  const array = isSqlite(sql)
    ? sql`json_each(CASE WHEN json_type(c.arguments,'$.attachment_ids')='array' THEN ${ids} ELSE '[]' END) refs`
    : sql`jsonb_array_elements_text(CASE WHEN jsonb_typeof(${ids})='array' THEN ${ids} ELSE '[]'::jsonb END) refs(value)`;

  return sql`NOT EXISTS (SELECT 1 FROM ${array} WHERE NOT EXISTS (
    SELECT 1 FROM visible_files f WHERE (f.id || '')=lower(refs.value)))`;
}
