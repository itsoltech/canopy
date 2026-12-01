import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { availableConnector } from "../github/installed-repositories.ts";
import { botThreadConnection } from "../store/module-access.ts";

function grantedConnector(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return sql`a.owner_user_id=${owner}::uuid AND a.status IN ('connected','error') AND (a.all_bots
    OR EXISTS (SELECT 1 FROM connector_bot_grants cg WHERE cg.account_id=a.id AND cg.bot_id=${bot}::uuid))`;
}

/** Final handoff follows the order of GitHub and connector grant edits, then bot settings and messenger routes. */
export function lockBotConversationAccess(sql: SqlClient.SqlClient, owner: string, bot: string) {
  const grant = grantedConnector(sql, owner, bot);

  return Effect.gen(function* () {
    yield* sql`SELECT g.id FROM github_accounts g WHERE g.owner_user_id=${owner}::uuid AND EXISTS (
      SELECT 1 FROM connector_accounts a WHERE a.github_account_id=g.id AND ${grant}) ORDER BY g.id FOR SHARE`;
    yield* sql`SELECT a.id FROM connector_accounts a WHERE ${grant} ORDER BY a.id FOR SHARE`;
    yield* sql`SELECT id FROM bots WHERE id=${bot}::uuid AND owner_user_id=${owner}::uuid FOR SHARE`;
  });
}

/** Include account revisions so replacing a credential invalidates native results even when the tool schemas match. */
export function botConversationAccessKey(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return sql<{ key: string }>`SELECT encode(sha256(convert_to(jsonb_build_array(
    b.configuration->'projectScope', b.configuration->'files', b.configuration->'webAccess', ${botThreadConnection(sql, owner)},
    (SELECT jsonb_agg(jsonb_build_array(a.id,a.revision,a.status,md5(a.tools::text),g.revision) ORDER BY a.id)
      FROM connector_accounts a LEFT JOIN github_accounts g ON g.id=a.github_account_id AND g.owner_user_id=a.owner_user_id
      WHERE ${grantedConnector(sql, owner, bot)} AND ${availableConnector(sql, owner, "a")})
    )::text,'UTF8')),'hex') AS key FROM bots b WHERE b.id=${bot}::uuid AND b.owner_user_id=${owner}::uuid`.pipe(
    Effect.map(([row]) => row?.key ?? ""),
  );
}
