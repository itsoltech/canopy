import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RuntimePaths } from "./config.ts";
import { hasLocalGatewayIdentity, hasPostgresData, sqliteDatabasePath } from "./database-profile.ts";
import type { Supervisor } from "./process.ts";

export interface LocalDatabaseOptions {
  directory: string;
  paths: RuntimePaths;
  env: NodeJS.ProcessEnv;
  supervisor: Supervisor;
  signal: AbortSignal;
}

async function sqliteMigration(options: LocalDatabaseOptions, status: boolean) {
  const { paths, directory, signal, supervisor } = options;
  signal.throwIfAborted();

  const { child, closed } = supervisor.start({
    name: "migrate",
    command: paths.bun,
    args: [paths.gateway, "migrate", ...(status ? ["--sqlite-status"] : [])],
    cwd: dirname(paths.gateway),
    env: {
      ...options.env,
      CANOPY_SQLITE_PATH: sqliteDatabasePath(directory),
      CANOPY_GATEWAY_ROLE: "desktop",
    },
  });

  const cancel = () => void supervisor.stopProcess("migrate");
  signal.addEventListener("abort", cancel, { once: true });

  try {
    await closed;
    signal.throwIfAborted();

    if (status && child.exitCode === 3) return "absent";

    if (child.exitCode !== 0) throw new Error("Could not prepare the local SQLite database. Check the desktop logs.");

    return "ready";
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export function assertNoLegacyCluster(directory: string) {
  if (lstatSync(join(directory, "postgres", "data", "PG_VERSION"), { throwIfNoEntry: false }))
    throw new Error(
      "Canopy Desktop no longer supports PostgreSQL. First install and run the last Canopy Desktop release that can migrate your profile to SQLite.",
    );
}

export async function prepareLocalDatabase(options: LocalDatabaseOptions) {
  const { directory } = options;
  const path = sqliteDatabasePath(directory);

  // The gateway verifies the authority record and database identity before we ignore any old cluster.
  if ((await sqliteMigration(options, true)) === "ready") return path;

  assertNoLegacyCluster(directory);

  if (
    hasPostgresData(directory) ||
    hasLocalGatewayIdentity(directory) ||
    lstatSync(path + ".desktop-import-lock", { throwIfNoEntry: false })
  )
    throw new Error("The local gateway database is missing. Restore the database from your backup.");

  await sqliteMigration(options, false);

  return path;
}

export async function existingSqliteSource(options: LocalDatabaseOptions) {
  if ((await sqliteMigration(options, true)) !== "ready")
    throw new Error("The local SQLite source is missing or incomplete.");

  return sqliteDatabasePath(options.directory);
}
