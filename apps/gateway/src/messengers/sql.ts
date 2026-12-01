import { Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

export { databaseNow, isSqlite, rowLock } from "../store/storage-sql.ts";

export function textArray(sql: SqlClient.SqlClient, values: readonly string[]) {
  return isSqlite(sql) ? sql`${JSON.stringify(values)}` : sql`${values}::text[]`;
}

export function arrayValues(sql: SqlClient.SqlClient, column: Statement.Fragment) {
  return isSqlite(sql) ? sql`SELECT value FROM json_each(${column})` : sql`SELECT unnest(${column}) AS value`;
}

const strings = Schema.mutable(Schema.Array(Schema.String));
const parseStrings = Schema.decodeUnknownSync(Schema.Union([strings, Schema.fromJsonString(strings)]));

export function readStrings(value: string[] | string): string[] {
  return parseStrings(value);
}

/** Preserve exact numeric ordering of Slack timestamps and use the schema's matching expression indexes. */
export function slackTimeOrder(sql: SqlClient.SqlClient, value: Statement.Fragment) {
  return isSqlite(sql) ? sql`canopy_slack_time_key(${value})` : value;
}

/** A successful provider post has a string confirmation and no error key, including JSON null. */
export function confirmedPost(sql: SqlClient.SqlClient, result: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`json_type(${result},'$.confirmation')='text' AND json_type(${result},'$.error') IS NULL`
    : sql`jsonb_typeof(${result}->'confirmation')='string' AND NOT ${result} ? 'error'`;
}
