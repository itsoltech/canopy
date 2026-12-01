import { isSqlite } from "../store/storage-sql.ts";
import { Effect, Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import type { ConfigRow } from "./persistence.ts";

const field = Schema.Struct({
  hlc: Schema.String,
  prev: Schema.String,
  value: Schema.MutableJson,
  seen: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))),
  edited: Schema.optionalKey(Schema.Boolean),
});

export const readFields = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, field)));
export const readDeleted = Schema.decodeUnknownSync(Schema.fromJsonString(field));

/** Keep the numeric revision for ordering in SQL and its exact decimal representation on the wire. */
export function configRows(sql: SqlClient.SqlClient, from: Statement.Fragment, alias = "config_items") {
  const table = sql(alias);

  if (!isSqlite(sql)) return sql<ConfigRow>`SELECT ${table}.* FROM ${from}`;

  return sql<Omit<ConfigRow, "fields" | "deleted"> & { fields: string; deleted: string; exact_revision: string }>`
    SELECT ${table}.*,CAST(${table}.revision AS TEXT) AS exact_revision FROM ${from}`.pipe(
    Effect.map((rows) =>
      rows.map(({ exact_revision, fields, deleted, ...rest }): ConfigRow => ({
        ...rest,
        revision: exact_revision,
        fields: readFields(fields),
        deleted: readDeleted(deleted),
      })),
    ),
  );
}
