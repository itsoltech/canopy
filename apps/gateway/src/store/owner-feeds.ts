import { SSH_SHELL } from "./ssh-permission.ts";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { botThreadConnection } from "./module-access.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

/** The owner's bot journal clock (migration 0091): bots, messages, turns and tool calls bump it at commit. */
export const BOT_CLOCK = `SELECT CAST(epoch AS text) AS id, CAST(revision AS text) AS revision FROM bot_view_clock WHERE owner_user_id = $1`;

export const BOT_CHANGES = `SELECT DISTINCT CAST(bot_id AS text) AS id, '' AS revision FROM bot_view_changes
  WHERE owner_user_id = $1 AND revision > CAST($2 AS bigint) AND revision <= CAST($3 AS bigint)`;

/** Waiting cards are outside the journal: per bot, its pending approvals and its threads' pending permissions. */
export const botCards = (owner: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (
      sql,
    ) => sql<FeedRow>`SELECT CAST(a.bot_id AS text) AS id, 'a' || count(*) || '/' || max(a.created_at) AS revision FROM bot_approvals a
  JOIN bots b ON b.id = a.bot_id WHERE b.owner_user_id = ${owner} AND a.status = 'pending' GROUP BY a.bot_id
  UNION ALL SELECT CAST(s.bot_id AS text), 't' || count(*) || '/' || max(q.created_at) FROM bot_started_threads s
  JOIN interaction_requests q ON q.thread_id = s.thread_id JOIN bots b ON b.id = s.bot_id
  WHERE b.owner_user_id = ${owner} AND ${botThreadConnection(sql, owner)}
    AND q.kind = 'permission' AND q.tool_name <> ${SSH_SHELL} AND q.status = 'pending' GROUP BY s.bot_id`,
  ).pipe(queryFamily("overview.feeds"), queryRpc);

export const CONNECTOR_REVISION = `SELECT md5(coalesce((SELECT string_agg(concat_ws(':', a.id, a.revision, a.status, a.updated_at, a.error), ',' ORDER BY a.id)
  FROM connector_accounts a WHERE a.owner_user_id = $1), '') || '#' ||
  coalesce((SELECT string_agg(o.connector_type, ',' ORDER BY o.connector_type) FROM connector_oauth_apps o WHERE o.owner_user_id = $1), '') || '#' ||
  coalesce((SELECT string_agg(concat_ws(':', m.id, m.revision,
    m.enabled AND m.status NOT IN ('needs_authorization','needs_reconnect','disconnected')), ',' ORDER BY m.id)
    FROM messenger_accounts m WHERE m.owner_user_id = $1 AND m.connector_account_id IS NOT NULL AND m.deleted_at IS NULL), '')) AS revision`;

// Include usedBy references and worker names; account read time alone does not change the list.
export const proxyRevision = (
  sqlite: boolean,
) => `SELECT md5(coalesce(string_agg(concat_ws(':', p.id, p.revision, p.updated_at,
    md5(${sqlite ? "json_remove(p.management_status,'$.checkedAt')" : "CAST(p.management_status - 'checkedAt' AS text)"}), CAST(p.account_plans AS text),
    (SELECT string_agg(i.harness || '/' || i.id, ',' ORDER BY i.harness, i.id)
      FROM provider_instances i WHERE i.proxy_id = p.id),
    (SELECT string_agg(w.harness || '/' || w.instance_id || ' on ' || d.name, ',' ORDER BY w.harness, w.instance_id, w.worker_id)
      FROM provider_instance_workers w JOIN workers d ON d.id = w.worker_id WHERE w.proxy_id = p.id)),
    ',' ORDER BY p.id), '')) AS revision
  FROM proxies p WHERE p.owner_user_id = $1`;

// Notices can be dismissed without advancing the configuration clock. Include their open set too.
export const configRevision = (sqlite: boolean) => `SELECT concat_ws(':',
  (SELECT CAST(epoch AS text) || '/' || revision FROM config_clock WHERE owner_user_id=$1),
  (SELECT md5(coalesce(string_agg(CAST(id AS text),',' ORDER BY id),'')) FROM config_history
    WHERE owner_user_id=$1 AND state='open' AND superseded_at>${sqlite ? "strftime('%Y-%m-%dT%H:%M:%f000Z','now','-90 days')" : "now()-interval '90 days'"})) AS revision`;

export type FeedRow = { id?: string; revision: string };

/** A revision query of the owner's overview feeds; `$1` is the owner and later parameters follow. */
export type FeedQuery = string | ((sqlite: boolean) => string);

export function feedRows(owner: string, text: FeedQuery, ...params: string[]) {
  return Effect.flatMap(SqlClient.SqlClient, (sql) => {
    const statement = Predicate.isString(text)
      ? text
      : text(sql.onDialectOrElse({ sqlite: () => true, orElse: () => false }));

    return sql.unsafe<FeedRow>(statement, [owner, ...params]);
  }).pipe(queryFamily("overview.feeds"), queryRpc);
}
