import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./sql.ts";

/** Only a JSON boolean in the current bot configuration grants owner permissions to outside participants. */
export function outsideRunGrant(sql: SqlClient.SqlClient, bot: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM bots grant_bot WHERE grant_bot.id=${bot} AND ${
    isSqlite(sql)
      ? sql`json_type(grant_bot.configuration,'$.trustedRunPermissions')='true'`
      : sql`grant_bot.configuration->'trustedRunPermissions'='true'::jsonb`
  })`;
}

/** Keep an already queued question, report or explicit callback bound to the grant that opened its route. */
export function watchReturnGrant(sql: SqlClient.SqlClient, call: Statement.Fragment, bot: Statement.Fragment) {
  return sql`(coalesce(${call}.tool->>'returnAuthority','')<>'owner' OR ${outsideRunGrant(sql, bot)})`;
}
