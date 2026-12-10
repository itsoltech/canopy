import { fromJson } from "@bufbuild/protobuf";
import { type Timestamp, TimestampSchema } from "@bufbuild/protobuf/wkt";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite } from "./store/storage-sql.ts";

export function advisoryLock(sql: SqlClient.SqlClient, key: string, seed: number) {
  return isSqlite(sql)
    ? Effect.void
    : sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},${seed}))`.pipe(Effect.asVoid);
}

/** Preserve the UTC microsecond suffix when normalizing an imported offset or a PG text timestamp. */
export function canonicalTime(value: Date | string): string {
  const ms = new Date(value).toISOString().slice(0, 19);

  const fraction =
    value instanceof Date ? value.toISOString().slice(20, 23) : (/[T ]\d\d:\d\d:\d\d\.(\d+)/.exec(value)?.[1] ?? "");

  return `${ms}.${fraction.padEnd(6, "0").slice(0, 6)}Z`;
}

export function timestampText(value: Timestamp): string {
  const seconds = new Date(Number(value.seconds) * 1000).toISOString().slice(0, 19);

  return seconds + "." + String(Math.floor(value.nanos / 1000)).padStart(6, "0") + "Z";
}

export function messageTimestamp(value: Date | string) {
  return fromJson(TimestampSchema, canonicalTime(value));
}

export function timestampParam(sql: SqlClient.SqlClient, value: Date | string | null) {
  return isSqlite(sql) ? sql`${value === null ? null : canonicalTime(value)}` : sql`${value}::timestamptz`;
}

export function wallTime(sql: SqlClient.SqlClient) {
  return isSqlite(sql) ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now')` : sql`clock_timestamp()`;
}

/** Schema-declared JSON/array columns are text only on SQLite. Decode just the selected columns. */
export function jsonRows<K extends string>(sql: SqlClient.SqlClient, ...columns: K[]) {
  return <R extends Partial<Record<K, unknown>>>(rows: readonly R[]): readonly R[] =>
    isSqlite(sql)
      ? rows.map((row) => {
          const decoded = { ...row };

          for (const column of columns) {
            const value = row[column];

            if (Predicate.isString(value)) decoded[column] = JSON.parse(value);
          }

          return decoded;
        })
      : rows;
}

export function arrayParam(sql: SqlClient.SqlClient, values: readonly string[], type: "uuid" | "text") {
  return isSqlite(sql)
    ? sql`${JSON.stringify(values)}`
    : sql`${values}${sql.literal(type === "uuid" ? "::uuid[]" : "::text[]")}`;
}
