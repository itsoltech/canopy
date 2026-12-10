import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import type { RuntimePaths, Secrets } from "./config.ts";
import { serializePostgresImport } from "./postgres-import-lock.ts";
import { startDatabase, stopOrphan } from "./database.ts";
import {
  desktopImportLockPath,
  hasLocalGatewayIdentity,
  hasPostgresData,
  hasSqliteState,
  postgresDataPath,
  sqliteDatabasePath,
} from "./database-profile.ts";
import {
  PostgresInstaller,
  postgresTestOptions,
  type DatabaseProgress,
  type PostgresTestOptions,
} from "./postgres-install.ts";
import { MigrationJournalFile, sourceFenced } from "./migration-state.ts";
import type { Supervisor } from "./process.ts";

export interface LocalDatabaseOptions {
  directory: string;
  paths: RuntimePaths;
  env: NodeJS.ProcessEnv;
  secrets: Secrets;
  supervisor: Supervisor;
  signal: AbortSignal;
  progress: (database: DatabaseProgress | undefined) => void;
  log: (line: string) => void;
  testing: PostgresTestOptions | undefined;
}

const decodeRuntime = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      databaseBootstrap: Schema.optionalKey(Schema.Literals(["postgres", "sqlite-v1"])),
    }),
  ),
);

function usesSqliteBootstrap(paths: RuntimePaths) {
  try {
    const target = decodeRuntime(readFileSync(join(dirname(paths.gateway), "target.json"), "utf8"));

    return target.databaseBootstrap === "sqlite-v1";
  } catch {
    throw new Error("Canopy could not read its database settings. Install the app again.");
  }
}

function postgresInstaller(options: LocalDatabaseOptions) {
  return new PostgresInstaller(
    options.paths.postgres,
    join(options.directory, "postgres"),
    options.progress,
    options.testing ?? postgresTestOptions(),
    options.log,
  );
}

export async function startLocalPostgres(options: LocalDatabaseOptions, bootstrap: boolean) {
  const { directory, paths, secrets, env, supervisor, signal, progress } = options;
  const installer = postgresInstaller(options);
  const binaries = await installer.ensure(signal);
  signal.throwIfAborted();
  progress({ phase: "ready", message: "Starting the local database…" });

  const database = await startDatabase({
    directory: join(directory, "postgres"),
    binaries,
    password: secrets.databasePassword,
    ...(bootstrap && {
      bootstrap: { runtimePassword: secrets.runtimeDatabasePassword, gateway: paths.gateway, bun: paths.bun },
    }),
    supervisor,
    env,
    signal,
  });

  progress(undefined);

  if (bootstrap) installer.cleanup();

  return { engine: "postgres" as const, ...database, binaries, major: installer.pin.major };
}

export type LocalDatabase = Awaited<ReturnType<typeof startLocalPostgres>> | { engine: "sqlite"; path: string };

async function sqliteMigration(options: LocalDatabaseOptions, status: boolean, sourceUrl?: string) {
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
      ...(!status && { CANOPY_SECRETS_KEY: options.secrets.secretsKey }),
      ...(sourceUrl && { CANOPY_DATABASE_URL: sourceUrl }),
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

export async function prepareLocalDatabase(options: LocalDatabaseOptions): Promise<LocalDatabase> {
  const { directory } = options;

  if (!usesSqliteBootstrap(options.paths)) {
    if (hasSqliteState(directory)) throw new Error("Open this profile with a version of Canopy that supports SQLite.");

    return startLocalPostgres(options, true);
  }

  const target = { engine: "sqlite", path: sqliteDatabasePath(directory) } as const;

  if ((await sqliteMigration(options, true)) === "ready") {
    // A kill after publication can leave the import controller's postmaster running.
    if (existsSync(join(postgresDataPath(directory), "postmaster.pid")))
      await serializePostgresImport(directory, options.signal, () => stopPublishedSource(options));

    return target;
  }

  if (hasPostgresData(directory)) {
    // A prepared move or join still needs its live source and matching export protocol.
    const relocation = new MigrationJournalFile(directory).read();

    if (relocation && !hasSqliteState(directory)) {
      if (sourceFenced(relocation))
        throw new Error("The local gateway is fenced for migration. Open migration to continue.");

      return startLocalPostgres(options, true);
    }

    await serializePostgresImport(directory, options.signal, () => importLocalPostgres(options));
  } else {
    if (hasLocalGatewayIdentity(directory) || lstatSync(desktopImportLockPath(directory), { throwIfNoEntry: false }))
      throw new Error("The local gateway database is missing. Restore the database from your backup.");

    await sqliteMigration(options, false);
  }

  options.progress(undefined);

  return target;
}

async function stopPublishedSource(options: LocalDatabaseOptions) {
  const data = postgresDataPath(options.directory);

  if (!existsSync(join(data, "postmaster.pid"))) return;
  const ctl = join(postgresInstaller(options).directory, "bin", process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl");

  await stopOrphan(data, ctl, options.env);
}

async function importLocalPostgres(options: LocalDatabaseOptions) {
  // A controller which survived Electron may have finished the import while we waited for its lock.
  if ((await sqliteMigration(options, true)) === "ready") return stopPublishedSource(options);
  const data = postgresDataPath(options.directory);

  if (!lstatSync(join(data, "PG_VERSION"), { throwIfNoEntry: false })?.isFile())
    throw new Error("The existing PostgreSQL cluster is incomplete. Restore the database from your backup.");

  try {
    const postgres = await startLocalPostgres(options, false);
    options.progress({ phase: "installing", message: "Copying your local database to SQLite…" });
    await sqliteMigration(options, false, postgres.adminUrl);
  } finally {
    await options.supervisor.stopProcess("postgres");
  }
}

export async function existingSqliteSource(options: LocalDatabaseOptions) {
  if ((await sqliteMigration(options, true)) !== "ready")
    throw new Error("The local SQLite source is missing or incomplete.");

  return { engine: "sqlite", path: sqliteDatabasePath(options.directory) } as const;
}
