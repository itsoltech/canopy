import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { legacyPostgresConfigured, legacyPostgresError, requiredSqlitePath } from "./database-path.ts";
import { bootstrapSqlite, sqliteInstallation, SQLITE_SCHEMA_VERSION } from "@canopy/db/sqlite-bootstrap";

type Environment = NodeJS.ProcessEnv;

/** The host may bind a service to an installation independently of its database volume. */
function gatewayInstallation(env: Environment, path: string, bootstrapId?: string, inspectOnly = false) {
  const expected = env["CANOPY_SQLITE_EXPECTED_ID"];

  if (bootstrapId !== undefined && expected !== undefined && bootstrapId !== expected)
    throw new Error("The requested bootstrap ID does not match the installation configured for this gateway.");
  const installation = sqliteInstallation(path, expected ?? bootstrapId, inspectOnly);

  if (expected !== undefined && !installation)
    throw new Error("The SQLite database does not match the installation configured for this gateway.");

  return installation;
}

export function gatewayInstallationId(env: Environment, path: string, bootstrapId?: string) {
  const installation = gatewayInstallation(env, path, bootstrapId);

  if (installation && installation.version !== SQLITE_SCHEMA_VERSION)
    throw new Error("The authoritative SQLite database requires a schema upgrade.");

  return installation?.id;
}

/** Even with CANOPY_MIGRATE disabled, a released gateway upgrades its already-authoritative SQLite file.
 * Leftover PostgreSQL settings matter only while that file is missing: they mark data left to migrate. */
export async function preparePublishedGatewaySqlite(env: Environment, path: string, bootstrapId?: string) {
  const installation = gatewayInstallation(env, path, bootstrapId);

  if (!installation && legacyPostgresConfigured(env)) throw legacyPostgresError();

  if (installation && installation.version !== SQLITE_SCHEMA_VERSION)
    await bootstrapSqlite({ sqlitePath: path, installationId: installation.id });

  return installation?.id;
}

/** A deploy step that never starts the gateway or its supervisor. Packaged desktops also use its status preflight. */
export async function migrateSqliteCli(args: readonly string[], env: Environment): Promise<number> {
  const statusOnly = args.length === 1 && args[0] === "--sqlite-status";

  if (!statusOnly && args.length) {
    console.error("Usage: canopy-gateway migrate [--sqlite-status]");

    return 64;
  }

  try {
    const path = requiredSqlitePath(env);
    const installationId = env["CANOPY_SQLITE_BOOTSTRAP_ID"];

    if (statusOnly) {
      // Compose verifies the installation UUID while the previous gateway can still hold its lease.
      const id = gatewayInstallation(env, path, installationId, true)?.id;

      // Launchers read 3 as a gateway that supports SQLite and has no database yet.
      if (!id) return 3;
      console.info(id);

      return 0;
    }

    if (await preparePublishedGatewaySqlite(env, path, installationId)) return 0;
    await prepareGatewaySqlite(env, path, installationId);
    console.info("SQLite database ready.");

    return 0;
  } catch (error) {
    if (error instanceof DatabaseMigrationError) {
      console.error(error.message);

      // Launchers read 78 from the status preflight as a gateway without SQLite support.
      return statusOnly ? 1 : 78;
    }

    console.error(
      "Could not verify or prepare the SQLite database. Check database access, free disk space and the installation's authority record.",
    );

    return 1;
  }
}

/** May run in the standalone server process when its own deploy step is enabled. */
export async function prepareGatewaySqlite(env: Environment, path: string, installationId?: string) {
  if (await preparePublishedGatewaySqlite(env, path, installationId)) return;
  await bootstrapSqlite({ sqlitePath: path, ...(installationId && { installationId }) });
}

/** Startup preparation of the gateway and its admin CLI. CANOPY_MIGRATE=0 leaves creation to the deploy step. */
export async function prepareStartupSqlite(env: Environment) {
  const path = requiredSqlitePath(env);

  if ((env["CANOPY_MIGRATE"] ?? "1") === "1") await prepareGatewaySqlite(env, path);
  else await preparePublishedGatewaySqlite(env, path);
}
