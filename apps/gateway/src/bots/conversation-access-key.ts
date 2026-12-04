import { rowLock, isSqlite } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { availableConnector } from "../github/installed-repositories.ts";
import { botThreadConnection } from "../store/module-access.ts";

function grantedConnector(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return sql`a.owner_user_id=${owner} AND a.status IN ('connected','error') AND (a.all_bots
    OR EXISTS (SELECT 1 FROM connector_bot_grants cg WHERE cg.account_id=a.id AND cg.bot_id=${bot}))`;
}

/** Final handoff follows the order of GitHub and connector grant edits, then bot settings and messenger routes. */
export function lockBotConversationAccess(sql: SqlClient.SqlClient, owner: string, bot: string) {
  const grant = grantedConnector(sql, owner, bot);

  return Effect.gen(function* () {
    yield* sql`SELECT g.id FROM github_accounts g WHERE g.owner_user_id=${owner} AND EXISTS (
      SELECT 1 FROM connector_accounts a WHERE a.github_account_id=g.id AND ${grant}) ORDER BY g.id ${rowLock(sql, sql`FOR SHARE`)}`;
    yield* sql`SELECT a.id FROM connector_accounts a WHERE ${grant} ORDER BY a.id ${rowLock(sql, sql`FOR SHARE`)}`;
    yield* sql`SELECT id FROM bots WHERE id=${bot} AND owner_user_id=${owner} ${rowLock(sql, sql`FOR SHARE`)}`;
  });
}

/** Include account revisions so replacing a credential invalidates native results even when the tool schemas match. */
export function botConversationAccessKey(sql: SqlClient.SqlClient, owner: string, bot: string) {
  const accounts = sql`FROM connector_accounts a LEFT JOIN github_accounts g
    ON g.id=a.github_account_id AND g.owner_user_id=a.owner_user_id
    WHERE ${grantedConnector(sql, owner, bot)} AND ${availableConnector(sql, owner, "a")}`;

  const threads = botThreadConnection(sql, owner);

  const key = isSqlite(sql)
    ? sql`config_content_hash(json_array(json(b.configuration->'projectScope'),json(b.configuration->'files'),
        json(b.configuration->'webAccess'),json(CASE WHEN ${threads} THEN 'true' ELSE 'false' END),
        json((SELECT CASE WHEN count(*)>0 THEN json_group_array(json_array(a.id,a.revision,a.status,
          md5(canopy_pg_jsonb_text(a.tools)),g.revision) ORDER BY a.id) END ${accounts}))))`
    : sql`encode(sha256(convert_to(jsonb_build_array(b.configuration->'projectScope',b.configuration->'files',
        b.configuration->'webAccess',${threads}, (SELECT jsonb_agg(jsonb_build_array(a.id,a.revision,a.status,
          md5(a.tools::text),g.revision) ORDER BY a.id) ${accounts}))::text,'UTF8')),'hex')`;

  return sql<{
    key: string;
  }>`SELECT ${key} ${isSqlite(sql) ? sql`|| b.history_generation` : sql``} AS key FROM bots b WHERE b.id=${bot} AND b.owner_user_id=${owner}`.pipe(
    Effect.map(([row]) => row?.key ?? ""),
  );
}
