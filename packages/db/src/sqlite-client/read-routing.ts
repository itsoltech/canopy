import { sqliteCommand } from "./statement-transaction.ts";
import type { Database } from "bun:sqlite";
import { Effect, Stream } from "effect";
import type { SqlConnection } from "effect/sql";

// SQLite reports transaction controls, ATTACH, and several setting PRAGMAs as "readonly".
// Bun also prepares just the first statement. Only admit an unambiguous single SELECT.
const select = /^\s*SELECT\b/i;
const withClause = /^\s*WITH\b/i;

// A CTE can end in DML. False negatives (including quoted keywords) stay on the writer.
const mutation = /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;
const ambiguous = /;[\s\S]*\S|\0|\bRETURNING\b/i;

// These depend on, or modify, the native connection. Match even quoted names and comments.
const local =
  /\b(?:changes|total_changes|last_insert_rowid|canopy_defer_replication|load_extension|fts3_tokenizer|optimize|geopoly_debug|sqlite_log|sqlite_stmt|sqlite_dbpage|sqlite_dbdata|sqlite_dbptr|dbstat|temp|sqlite_temp_(?:master|schema))\b|\bpragma_/i;

const sessionChange = /\b(?:ATTACH|TEMP|TEMPORARY|PRAGMA|load_extension|fts3_tokenizer)\b/i;

const simplePragmaRead =
  /^\s*PRAGMA\s+(?:journal_mode|synchronous|user_version|foreign_keys|busy_timeout|query_only)\s*;?\s*$/i;

export function sqliteReadRouting() {
  let shared = true;

  return {
    shared: () => shared,
    initialize(db: Database) {
      // A view or generated column can hide a connection-local function from the outer SELECT.
      shared = !db
        .query<{ sql: string }, []>("SELECT sql FROM main.sqlite_schema WHERE type IN ('table','view')")
        .all()
        .some((row) => local.test(row.sql));
    },
    writerStatement(sql: string) {
      if (!shared || !(sessionChange.test(sql) || local.test(sql))) return;

      // Temporary objects can shadow unqualified names. Preserve session settings and the
      // name resolution of this writer, including changes made through a raw reservation.
      const command = sqliteCommand(sql);

      if (
        command === "CREATE" ||
        command === "ALTER" ||
        command === "ATTACH" ||
        ((command === "PRAGMA" || command === "EXPLAIN") && !simplePragmaRead.test(sql)) ||
        /\b(?:load_extension|fts3_tokenizer)\b/i.test(sql)
      )
        shared = false;
    },
    eligible(sql: string) {
      return (
        shared &&
        (select.test(sql) || (withClause.test(sql) && !mutation.test(sql))) &&
        !ambiguous.test(sql) &&
        !local.test(sql)
      );
    },
  };
}

export interface SqliteAccess {
  readonly acquirer: SqlConnection.Acquirer;
  readonly borrower: SqlConnection.Borrower;
}

// SqlClient hands the borrower a callback without its SQL. Standalone streams use the
// scoped acquirer. Both receive this dispatcher; transactions and sql.reserve get the writer.
export function routedConnection(choose: (sql: string) => SqliteAccess): SqlConnection.Connection {
  return {
    execute: (sql, params, transform) => choose(sql).borrower((conn) => conn.execute(sql, params, transform)),
    executeRaw: (sql, params) => choose(sql).borrower((conn) => conn.executeRaw(sql, params)),
    executeUnprepared: (sql, params, transform) =>
      choose(sql).borrower((conn) => conn.executeUnprepared(sql, params, transform)),
    executeValues: (sql, params) => choose(sql).borrower((conn) => conn.executeValues(sql, params)),
    executeValuesUnprepared: (sql, params) => choose(sql).borrower((conn) => conn.executeValuesUnprepared(sql, params)),
    executeStream: (sql, params, transform) =>
      Stream.unwrap(Effect.map(choose(sql).acquirer, (conn) => conn.executeStream(sql, params, transform))),
  };
}
