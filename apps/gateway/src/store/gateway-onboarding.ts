import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite, rowLock } from "./storage-sql.ts";

/** Only the initial claim seeds tips. The setup offer lasts through restarts of that version. */
export function offerGatewayOnboarding(version: string, userId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{ first_version: string | null }>`
          SELECT first_version FROM gateway_onboarding ${rowLock(sql)}`;

        if (!row) return false;

        if (row.first_version !== null) return row.first_version === version;

        yield* sql`UPDATE gateway_onboarding SET first_version = ${version}`;

        // A PostgreSQL import can carry an unclaimed onboarding row from the old installation.
        if (isSqlite(sql) && (yield* sql`SELECT 1 FROM sqlite_schema WHERE name='canopy_postgres_import'`).length)
          return true;

        yield* sql`INSERT INTO user_settings (user_id, settings, version)
          VALUES (${userId}, ${JSON.stringify({ tipsAndExamplesDefault: true })}, 1)
          ON CONFLICT (user_id) DO NOTHING`;

        return true;
      }),
    );
  });
}
