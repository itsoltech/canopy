import { type Context, Effect, Stream } from "effect";
import { SqlClient, type SqlConnection, SqlError } from "effect/sql";
import { sqliteCall } from "../execute.ts";
import { sqliteBindings } from "../bindings.ts";
import { ReadChannel } from "./channel.ts";
import { readBudget } from "./budget.ts";
import type { Command } from "./protocol.ts";

export const readError = (cause: unknown) =>
  cause instanceof SqlError.SqlError
    ? cause
    : new SqlError.SqlError({ reason: SqlError.classifySqliteError(cause, { operation: "execute" }) });

export function readConnection(
  channel: ReadChannel,
  budget: Context.Reference<number>,
  eligible: (sql: string) => boolean,
  exceeded: () => void,
) {
  let active = true;
  let queueMs = 0;

  const query = (sql: string, params: readonly unknown[], values: boolean, cached: boolean) =>
    Effect.withFiber((fiber) =>
      Effect.tryPromise({
        try: (signal) => {
          if (!active || !eligible(sql)) throw new Error("Statement outside the SQLite read lease");

          const time = readBudget(fiber.getRef(budget), exceeded, queueMs);
          queueMs = 0;

          return channel.request(
            {
              kind: "query",
              sql,
              params: sqliteBindings(params),
              values,
              cached,
              safe: fiber.getRef(SqlClient.SafeIntegers),
            },
            time,
            signal,
          );
        },
        catch: readError,
      }),
    );

  const rows = (
    sql: string,
    params: readonly unknown[],
    transform: Parameters<SqlConnection.Connection["execute"]>[2],
    cached: boolean,
  ) =>
    Effect.flatMap(query(sql, params, false, cached), (reply) =>
      sqliteCall("execute", () => {
        if (reply.kind !== "rows") throw new Error("Expected SQLite rows");

        return transform ? transform(reply.rows) : reply.rows;
      }),
    );

  const values = (sql: string, params: readonly unknown[], cached: boolean) =>
    Effect.map(query(sql, params, true, cached), (reply) => {
      if (reply.kind !== "values") throw new Error("Expected SQLite values");

      return reply.values;
    });

  const connection: SqlConnection.Connection = {
    execute: (sql, params, transform) => rows(sql, params, transform, true),
    executeRaw: (sql, params) => rows(sql, params, undefined, true),
    executeUnprepared: (sql, params, transform) => rows(sql, params, transform, false),
    executeValues: (sql, params) => values(sql, params, true),
    executeValuesUnprepared: (sql, params) => values(sql, params, false),
    executeStream: (sql, params, transform) =>
      Stream.unwrap(Effect.map(rows(sql, params, transform, false), Stream.fromArray)),
  };

  return {
    connection,
    waited: (ms: number) => {
      queueMs = ms;
    },
    control: (kind: Extract<Command["kind"], "begin" | "release">) =>
      Effect.tryPromise({
        try: () => channel.request({ kind }),
        catch: readError,
      }),
    end: () => {
      active = false;
    },
  };
}
