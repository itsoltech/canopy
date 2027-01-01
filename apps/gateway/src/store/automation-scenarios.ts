import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "./errors.ts";
import { isSqlite } from "./storage-sql.ts";
import { withSqlTransaction } from "./transaction.ts";

export function readScenarios(owner: string, automationId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql))
      return yield* Effect.fail(new Invalid("Automations require SQLite. Migrate the gateway to SQLite."));

    const [set] = yield* sql<{ revision: number; data: string }>`
      SELECT coalesce(s.revision,0) AS revision,coalesce(s.data,'[]') AS data
      FROM automation_flows f
      LEFT JOIN automation_scenarios s ON s.owner_user_id=f.owner_user_id AND s.flow_id=f.id
      WHERE f.owner_user_id=${owner} AND f.id=${automationId}`;

    if (!set) return yield* Effect.fail(new NotFound("Automation not found. Refresh the list."));

    return set;
  });
}

export function saveScenarios(owner: string, automationId: string, revision: number, data: string) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // BEGIN IMMEDIATE holds the writer lock from the owner and revision check through the upsert.
      const current = yield* readScenarios(owner, automationId);

      if (current.revision !== revision)
        return yield* Effect.fail(new Invalid("These test scenarios changed. Reload them and try again."));

      yield* sql`INSERT INTO automation_scenarios(owner_user_id,flow_id,revision,data)
        VALUES(${owner},${automationId},${revision + 1},${data})
        ON CONFLICT(owner_user_id,flow_id) DO UPDATE SET revision=excluded.revision,data=excluded.data`;

      return { revision: revision + 1, data };
    }),
  );
}
