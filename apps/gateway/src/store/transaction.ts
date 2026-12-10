import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export type StoreDatabase = SqlClient.SqlClient;

export function withSqlTransaction<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect));
}
