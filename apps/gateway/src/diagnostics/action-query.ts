import { isSqlite } from "../store/storage-sql.ts";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import type { DiagnosticsHost } from "./ports.ts";
import { queryFamily } from "./query-context.ts";

export function actionQuery<A extends object>(
  host: DiagnosticsHost,
  text: string | ((sqlite: boolean) => string),
  parameters: readonly (string | Uint8Array)[],
) {
  return host.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql
        .unsafe<A>(Predicate.isString(text) ? text : text(isSqlite(sql)), parameters)
        .pipe(queryFamily("diagnostics.write"));
    }),
  );
}
