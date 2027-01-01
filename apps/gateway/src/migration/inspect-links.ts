import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqliteStatus } from "@canopy/db/sqlite-bootstrap";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { requiredSqlitePath } from "../database-path.ts";
import { consolidationPreflight } from "./consolidation-inventory.ts";

/** The operator's configured gateway owner determines the scope of the report. */
export function inspectLinks(env: NodeJS.ProcessEnv) {
  const email = env["CANOPY_DEV_USER_EMAIL"] ?? "dev@localhost";

  const path = requiredSqlitePath(env);

  if (sqliteStatus(path) !== "ready") throw new DatabaseMigrationError("The gateway SQLite database is missing.");

  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const [owner] = yield* sql<{
        id: string;
      }>`SELECT id FROM users WHERE email=${email} AND disabled_at IS NULL`;

      if (!owner) return yield* Effect.fail(new DatabaseMigrationError("The configured gateway owner was not found."));

      const { source, home, sharedWorkers, peers, redirects, blockers } = yield* consolidationPreflight(owner.id);

      return {
        action: "inspect-links",
        source: { nodeId: source.nodeId, name: source.name },
        home: Object.fromEntries(Object.entries(home).map(([kind, records]) => [kind, records.length])),
        referencedSharedWorkers: sharedWorkers.length,
        peers,
        redirects: redirects.length,
        blockers,
      };
    }).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
}
