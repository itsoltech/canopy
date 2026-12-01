import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

export function idPrefix(sql: SqlClient.SqlClient, id: Statement.Fragment) {
  return isSqlite(sql) ? sql`substr(${id},1,instr(${id}||':',':')-1)` : sql`split_part(${id},':',1)`;
}

export function marketplaceMetadata(sql: SqlClient.SqlClient) {
  return isSqlite(sql) ? sql`json_remove(marketplace,'$.plugins')` : sql`marketplace - 'plugins'`;
}
