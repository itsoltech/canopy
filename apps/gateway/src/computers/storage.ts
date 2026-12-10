import { Effect, Predicate, Schema } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

const SQLITE_NOW = "strftime('%Y-%m-%dT%H:%M:%f000Z','now')";

function computerDialect(sql: SqlClient.SqlClient) {
  const sqlite = isSqlite(sql);

  return {
    sqlite,
    now: sqlite ? SQLITE_NOW : "now()",
    lock: sqlite ? "" : "FOR UPDATE",
    set: (parameter: number, type: "text" | "uuid" = "uuid") =>
      sqlite ? `SELECT value FROM json_each($${parameter})` : `SELECT unnest($${parameter}::${type}[]) AS value`,
  };
}

export type ComputerDialect = ReturnType<typeof computerDialect>;

export type ComputerQuery = string | ((dialect: ComputerDialect) => string);

export type ComputerColumns = { json?: readonly string[]; dates?: readonly string[]; flags?: readonly string[] };

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.MutableJson));

export function computerQuery<A extends object>(
  sql: SqlClient.SqlClient,
  statement: ComputerQuery,
  parameters: readonly unknown[] = [],
  columns?: ComputerColumns,
): Effect.Effect<readonly A[], SqlError.SqlError> {
  const d = computerDialect(sql);
  const text = Predicate.isString(statement) ? statement : statement(d);
  const params = d.sqlite ? parameters.map((p) => (Array.isArray(p) ? JSON.stringify(p) : p)) : parameters;
  const query = sql.unsafe<A>(text, params);

  if (!d.sqlite || !columns) return query;

  return Effect.map(query, (rows) =>
    rows.map((row) => {
      const result = { ...row };

      for (const key of columns.json ?? [])
        if (Predicate.hasProperty(row, key) && row[key] != null) Object.assign(result, { [key]: parseJson(row[key]) });

      for (const key of columns.dates ?? [])
        if (Predicate.hasProperty(row, key) && Predicate.isString(row[key]))
          Object.assign(result, { [key]: new Date(row[key]) });

      for (const key of columns.flags ?? [])
        if (Predicate.hasProperty(row, key) && row[key] != null) Object.assign(result, { [key]: Boolean(row[key]) });

      return result;
    }),
  );
}
