import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseMigrationError, sqlitePath } from "@canopy/db/migration-source";

type Environment = NodeJS.ProcessEnv;

/** Only a release that still ships the importer can turn a PostgreSQL installation into a SQLite one. */
export function legacyPostgresError() {
  return new DatabaseMigrationError(
    "CANOPY_DATABASE_URL selects a PostgreSQL database, and this gateway has no SQLite database yet. " +
      "This Canopy release cannot import PostgreSQL. Install a release that can, such as 0.14.0, start it once to " +
      "migrate your data to SQLite, then update again. For a new, empty gateway, unset CANOPY_DATABASE_URL.",
  );
}

export function legacyPostgresConfigured(env: Environment) {
  return Boolean(env["CANOPY_DATABASE_URL"]?.trim());
}

/** The desktop supervisor selects its own file. Every other gateway has a default location. */
export function gatewayDatabaseEnvironment(env: Environment): Environment {
  if (env["CANOPY_SQLITE_PATH"] || env["CANOPY_GATEWAY_ROLE"] === "desktop") return env;
  const state = env["STATE_DIRECTORY"]?.split(":")[0];
  const base = state || join(env["XDG_DATA_HOME"] || join(env["HOME"] || homedir(), ".local", "share"), "canopy");

  return { ...env, CANOPY_SQLITE_PATH: join(base, "database", "gateway.sqlite") };
}

export function requiredSqlitePath(env: Environment): string {
  const path = sqlitePath(env);

  if (path) return path;

  throw legacyPostgresConfigured(env)
    ? legacyPostgresError()
    : new DatabaseMigrationError("Set CANOPY_SQLITE_PATH to the gateway's SQLite database.");
}
