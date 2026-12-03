import { sqliteRuntimeReady } from "./database-path.ts";
import { bootstrapSqlite, sqliteInstallation, SQLITE_SCHEMA_VERSION } from "@canopy/db/sqlite-bootstrap";
import { databaseUrl, legacyRuntimeRole } from "@canopy/db/database-credentials";
import { applyPostgresMigrations } from "./migrate-cli.ts";

type Environment = Readonly<Record<string, string | undefined>>;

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

/** Even with PG auto-migration disabled, a released gateway upgrades its already-authoritative SQLite file. */
export async function preparePublishedGatewaySqlite(env: Environment, path: string, bootstrapId?: string) {
  const installation = gatewayInstallation(env, path, bootstrapId);

  if (installation && installation.version !== SQLITE_SCHEMA_VERSION)
    await bootstrapSqlite({ sqlitePath: path, installationId: installation.id });

  return installation?.id;
}

/** Packaged desktops run preflight before starting their old database process. */
export async function migrateSqliteCli(args: readonly string[], env: Environment, path: string): Promise<number> {
  const statusOnly = args.length === 1 && args[0] === "--sqlite-status";

  if (!statusOnly && args.length) {
    console.error("Usage: canopy-gateway migrate [--sqlite-status]");

    return 64;
  }

  try {
    const installationId = env["CANOPY_SQLITE_BOOTSTRAP_ID"];

    // Compose verifies the installation UUID while the previous gateway can still hold its lease.
    const id = statusOnly
      ? gatewayInstallation(env, path, installationId, true)?.id
      : await preparePublishedGatewaySqlite(env, path, installationId);

    if (id) {
      if (statusOnly) console.info(id);

      return 0;
    }

    if (env["CANOPY_DATABASE_URL"] && !sqliteRuntimeReady) {
      console.error("This gateway build does not support upgrading a PostgreSQL installation to SQLite.");

      return 78;
    }

    if (statusOnly) return 3;
    await prepareGatewaySqlite(env, path, {
      isolatedSource: env["CANOPY_SQLITE_ISOLATED_SOURCE"] === "1",
      installationId,
    });
    console.info("SQLite database ready.");

    return 0;
  } catch {
    // PostgreSQL failures may include query parameters or credentials.
    console.error(
      "Could not verify or prepare the SQLite database. Check database access, free disk space and the installation's authority record.",
    );

    return 1;
  }
}

/** May run in the standalone server process when its own deploy step is enabled. */
export async function prepareGatewaySqlite(
  env: Environment,
  path: string,
  options: { isolatedSource?: boolean; installationId?: string | undefined } = {},
) {
  if (await preparePublishedGatewaySqlite(env, path, options.installationId)) return;

  if (env["CANOPY_DATABASE_URL"] && !sqliteRuntimeReady)
    throw new Error("This build does not support switching an existing installation to SQLite.");
  const source = env["CANOPY_DATABASE_URL"] ? databaseUrl(env) : undefined;
  const role = source && legacyRuntimeRole(env, source);
  await bootstrapSqlite({
    sqlitePath: path,
    ...(options.installationId && { installationId: options.installationId }),
    ...(source && {
      postgresUrl: source,
      ...(role && { legacyRuntimeRole: role }),
      prepareSource: async () => {
        await applyPostgresMigrations(env, source);
      },
      isolatedLegacySource:
        options.isolatedSource ||
        (env["CANOPY_GATEWAY_ROLE"] === "desktop" && new URL(source).hostname === "127.0.0.1"),
    }),
  });
}
