import { Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import type { MessengerProvider } from "./provider.ts";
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

/** Slack's message ts stays fixed across edits. event_ts can refer to a later callback. */
export function slackMessageTime(sql: SqlClient.SqlClient, id: Statement.Fragment) {
  return isSqlite(sql)
    ? slackTimeOrder(sql, id)
    : sql`CASE WHEN ${id} ~ '^[0-9]+[.][0-9]+$' THEN CAST(${id} AS NUMERIC) END`;
}

/** Use the same order for the bot's input and the owner's receipts (message alias m). */
export function inboundMessageOrder(sql: SqlClient.SqlClient, provider: MessengerProvider) {
  return provider === "slack"
    ? sql`${slackMessageTime(sql, sql`m.source_message_id`)},m.received_at,m.id`
    : sql`m.received_at,m.id`;
}

/** A successful provider post has a string confirmation and no error key, including JSON null. */
export function confirmedPost(sql: SqlClient.SqlClient, result: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`json_type(${result},'$.confirmation')='text' AND json_type(${result},'$.error') IS NULL`
    : sql`jsonb_typeof(${result}->'confirmation')='string' AND NOT ${result} ? 'error'`;
}
