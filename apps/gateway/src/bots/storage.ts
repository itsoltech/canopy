import { Effect, Predicate, Schema } from "effect";
import type { SqlClient, SqlError, Statement } from "effect/sql";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";

export { isSqlite, databaseNow, rowLock, secondsFromNow, uuidSet } from "../store/storage-sql.ts";

type Client = SqlClient.SqlClient;

export function botTime(sql: Client, value: Date | string | null) {
  return isSqlite(sql) ? sql`${value}` : sql`${value}::timestamptz`;
}

export function textSet(sql: Client, values: readonly string[]) {
  return isSqlite(sql)
    ? sql`SELECT value FROM json_each(${JSON.stringify(values)})`
    : sql`SELECT unnest(${values}::text[])`;
}

export function jsonObjectFunction(sql: Client) {
  return isSqlite(sql) ? sql`json_object` : sql`jsonb_build_object`;
}

export function positionOf(sql: Client, value: string, column: Statement.Fragment) {
  return isSqlite(sql) ? sql`instr(${column}, ${value})` : sql`position(${value} in ${column})`;
}

const parseStoredJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** SQLite results have no column type metadata. Each projection declares its structured fields. */
function sqliteRows(
  sql: Client,
  json: readonly string[],
  flags: readonly string[] = [],
  dates: readonly string[] = [],
) {
  return <R extends object>(effect: Effect.Effect<readonly R[], SqlError.SqlError>) =>
    isSqlite(sql)
      ? Effect.map(effect, (rows) =>
          rows.map((row) => {
            const result = { ...row };

            for (const column of json)
              if (Predicate.hasProperty(row, column) && row[column] != null)
                Object.assign(result, { [column]: parseStoredJson(row[column]) });

            for (const column of flags)
              if (Predicate.hasProperty(row, column) && row[column] != null)
                Object.assign(result, { [column]: Boolean(row[column]) });

            for (const column of dates)
              if (Predicate.hasProperty(row, column) && Predicate.isString(row[column]))
                Object.assign(result, { [column]: new Date(row[column]) });

            return result;
          }),
        )
      : effect;
}

export const jsonRows = (sql: Client, ...columns: string[]) => sqliteRows(sql, columns);

const readOwnerCheckpoint = Schema.decodeUnknownSync(
  Schema.Struct({ ownerContext: Schema.Literal(true), messages: Schema.Array(Schema.Unknown) }),
);

function restoreCheckpoint<R extends object>(row: R): R {
  if (!Predicate.hasProperty(row, "checkpoint") || Array.isArray(row.checkpoint)) return row;
  const saved = readOwnerCheckpoint(row.checkpoint);

  return { ...row, ownerContext: saved.ownerContext, checkpoint: saved.messages };
}

export const turnRows =
  (sql: Client) =>
  <R extends object>(effect: Effect.Effect<readonly R[], SqlError.SqlError>) =>
    sqliteRows(
      sql,
      ["checkpoint", "handoff_configuration"],
      ["reaction_input"],
      ["handoff_deadline"],
    )(effect).pipe(Effect.map((rows) => rows.map(restoreCheckpoint)));

export const callRows = (sql: Client) => sqliteRows(sql, ["arguments", "tool", "result"], ["has_approval"]);

export const botRows = (sql: Client) =>
  sqliteRows(
    sql,
    ["configuration", "move_notes", "move_reconnect"],
    [],
    ["archived_at", "created_at", "updated_at", "deleted_at"],
  );

export const approvalRows = (sql: Client) =>
  sqliteRows(
    sql,
    ["proposed_bot", "arguments", "options", "rule_options", "allowed_by_rule"],
    ["parked"],
    ["created_at", "expires_at"],
  );

export const messageRows = (sql: Client) =>
  sqliteRows(
    sql,
    ["quotes", "attachments", "reactions", "mentions", "setting_changes", "plugin_proposal_file"],
    ["owner_message"],
    ["created_at"],
  );

export const wakeupRows = (sql: Client) => sqliteRows(sql, [], ["delivered", "cancelled"], ["run_at"]);

/** A closed room assignment can still occupy the worker until its durable interrupt enters the outbox. */
export function roomInterruptUnsent(sql: Client, bot: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM bot_room_jobs j JOIN bot_room_harness_runs h ON h.job_id=j.id
    WHERE j.bot_id=${bot} AND j.status!='running' AND h.outcome IS NULL AND NOT h.interrupt_sent)`;
}

/** One head per bot. A live lease takes precedence over handoffs and ordinary queued inputs. */
export function headTurnJoin(sql: Client) {
  return sql`JOIN bot_turns t ON t.id=(SELECT q.id FROM bot_turns q
    WHERE q.bot_id=b.id AND q.status IN ('queued','running','waiting')
      ${isSqlite(sql) ? sql`AND NOT EXISTS (SELECT 1 FROM bot_history_resets x WHERE x.bot_id=b.id AND x.lease_until>${databaseNow(sql)})` : sql``}
    ORDER BY CASE WHEN q.status='running' AND q.lease_until>${databaseNow(sql)} THEN 0
      WHEN q.handoff_configuration IS NOT NULL THEN 1 ELSE 2 END, q.created_at,q.id LIMIT 1)`;
}

/** Both polling and dispatch use the bot's whole queue, including private turns waiting for their owner. */
export function botBusy(sql: Client, bot: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM bot_turns t WHERE t.bot_id = ${bot} AND t.status IN ('queued','running','waiting'))`;
}

/** A candidate deferred behind an open batch wakes as soon as that batch closes. */
export function triggerEventReady(sql: Client) {
  const candidates = isSqlite(sql) ? sql`json_each(e.candidates) c` : sql`jsonb_array_elements(e.candidates) c(value)`;
  const batch = sql`c.value->>'afterBatch'`;

  return sql`(e.held_until IS NULL OR e.held_until <= ${databaseNow(sql)}) AND EXISTS (
    SELECT 1 FROM ${candidates} WHERE ${batch} IS NULL OR NOT EXISTS (
      SELECT 1 FROM bot_trigger_batches x WHERE x.id = ${isSqlite(sql) ? batch : sql`CAST(${batch} AS uuid)`} AND x.status = 'open'))`;
}

export function timeAfter(sql: Client, time: Statement.Fragment, seconds: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`CASE WHEN ${time} IS NOT NULL AND ${seconds} IS NOT NULL THEN canopy_timestamp_add(${time},${seconds}*1000) END`
    : sql`${time} + make_interval(secs => ${seconds})`;
}

export const RETAINED_TRIGGER_ORIGIN = "Retained origin";

/** Closed, settled trigger batches due for payload expiration. */
export function expiredTriggerBatch(sql: SqlClient.SqlClient, now: Date) {
  return sql`x.status<>'open' AND x.reason<>${RETAINED_TRIGGER_ORIGIN}
    AND x.closed_at < ${botTime(sql, new Date(now.getTime() - 1_209_600_000))}
    AND NOT EXISTS (SELECT 1 FROM bot_turns t WHERE t.id=x.turn_id AND t.status IN ('queued','running','waiting'))`;
}
