import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import {
  pendingSqliteRestore,
  sqliteArchiveVersion,
  SQLITE_SCHEMA_VERSION,
  sqliteStatus,
} from "@canopy/db/sqlite-bootstrap";
import { DatabaseMigrationError } from "./postgres-tools.ts";
import * as postgres from "./postgres.ts";
import { requireStorageSpace } from "./cutover-files.ts";
import { sqliteMetadata } from "./sqlite-archive.ts";
import { acquireSqliteLifecycle } from "./sqlite-lifecycle.ts";
import { openRelocationDatabase } from "./sqlite-relocation.ts";

export function sqlitePath(env: NodeJS.ProcessEnv) {
  const path = env["CANOPY_SQLITE_PATH"];

  if (path !== undefined && !isAbsolute(path))
    throw new DatabaseMigrationError("Use an absolute SQLite database path.");

  return path;
}

export type DatabaseCapacity =
  | postgres.DatabaseCapacity
  | { engine: "sqlite"; sqliteSchemaVersion: number; databaseBytes: number };

export async function inspectDatabaseCapacity(env: NodeJS.ProcessEnv): Promise<DatabaseCapacity> {
  const path = sqlitePath(env);

  if (!path) return postgres.inspectDatabaseCapacity(env);
  using db = openRelocationDatabase(path, 5000, true);

  const capacity = db
    .query<{ bytes: number }, []>("SELECT page_count*page_size AS bytes FROM pragma_page_count,pragma_page_size")
    .get();

  if (!capacity || !Number.isSafeInteger(capacity.bytes) || capacity.bytes <= 0)
    throw new DatabaseMigrationError("Invalid SQLite database size.");

  return { engine: "sqlite", sqliteSchemaVersion: sqliteArchiveVersion(db), databaseBytes: capacity.bytes };
}

export async function preflightDatabase(env: NodeJS.ProcessEnv, source: DatabaseCapacity) {
  const path = sqlitePath(env);

  if (!path && "postgresMajor" in source) {
    await postgres.preflightDatabase(env, source);

    return;
  }

  if (
    !path ||
    !("sqliteSchemaVersion" in source) ||
    ![1, 2, SQLITE_SCHEMA_VERSION].includes(source.sqliteSchemaVersion)
  )
    throw new DatabaseMigrationError("Use the same database engine and a compatible schema at the destination.");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  using _offline = acquireSqliteLifecycle(path);

  if (sqliteStatus(path) !== "bootstrap" || (await Bun.file(path + ".authority").exists()))
    throw new DatabaseMigrationError("Use an empty SQLite database destination for the restore.");
  await requireStorageSpace(dirname(path), BigInt(source.databaseBytes) * 2n);
}

export async function withTrialDatabase<T>(
  env: NodeJS.ProcessEnv,
  runId: string,
  use: (env: NodeJS.ProcessEnv) => Promise<T>,
) {
  const path = sqlitePath(env);

  if (!path) return postgres.withTrialDatabase(env, runId, use);
  const directory = await mkdtemp(join(dirname(path), ".canopy-trial-"));

  try {
    return await use({ ...env, CANOPY_SQLITE_PATH: join(directory, "gateway.sqlite") });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function inspectDatabase(env: NodeJS.ProcessEnv) {
  const path = sqlitePath(env);

  return path ? sqliteMetadata(path, env) : postgres.inspectDatabase(env);
}

export async function readRestoreReceipt(env: NodeJS.ProcessEnv, runId: string) {
  const path = sqlitePath(env);

  if (!path) return postgres.readRestoreReceipt(env, runId);

  if (pendingSqliteRestore(path, runId) || sqliteStatus(path) === "bootstrap") return undefined;
  using db = openRelocationDatabase(path, 5000, true);

  return (
    db
      .query<postgres.RestoreReceipt, [string]>(
        "SELECT run_id AS runId,archive_sha256 AS archiveSha256 FROM gateway_relocation_receipts WHERE run_id=?",
      )
      .get(runId) ?? undefined
  );
}

export async function inspectTrialSample(env: NodeJS.ProcessEnv) {
  const path = sqlitePath(env);

  if (!path) return postgres.inspectTrialSample(env);
  using db = openRelocationDatabase(path);

  return db
    .query<Awaited<ReturnType<typeof postgres.inspectTrialSample>>, []>(`SELECT
    (SELECT count(*) FROM threads) AS threads,(SELECT count(*) FROM workers) AS workers,
    (SELECT count(*) FROM mobile_devices) AS devices,(SELECT count(*) FROM attachments) AS attachments`)
    .get()!;
}
