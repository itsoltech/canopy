import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseMigrationError } from "@canopy/db/migration-source";
import {
  pendingSqliteRestore,
  sqliteArchiveVersion,
  sqliteStatus,
  SQLITE_SCHEMA_VERSION,
} from "@canopy/db/sqlite-bootstrap";
import type { capacitySchema } from "@canopy/domain/cutover-protocol";
import { requiredSqlitePath } from "../database-path.ts";
import { requireStorageSpace } from "./cutover-files.ts";
import { sqliteMetadata, type RestoreReceipt } from "./sqlite-archive.ts";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";
import { openRelocationDatabase } from "./sqlite-relocation.ts";

export interface DatabaseCapacity {
  engine: "sqlite";
  sqliteSchemaVersion: number;
  databaseBytes: number;
}

export async function inspectDatabaseCapacity(env: NodeJS.ProcessEnv): Promise<DatabaseCapacity> {
  using db = openRelocationDatabase(requiredSqlitePath(env), 5000, true);

  const capacity = db
    .query<{ bytes: number }, []>("SELECT page_count*page_size AS bytes FROM pragma_page_count,pragma_page_size")
    .get();

  if (!capacity || !Number.isSafeInteger(capacity.bytes) || capacity.bytes <= 0)
    throw new DatabaseMigrationError("Invalid SQLite database size.");

  return { engine: "sqlite", sqliteSchemaVersion: sqliteArchiveVersion(db), databaseBytes: capacity.bytes };
}

export async function preflightDatabase(env: NodeJS.ProcessEnv, source: typeof capacitySchema.Type) {
  const path = requiredSqlitePath(env);

  // A source on an older release can still report a PostgreSQL database.
  if (!("sqliteSchemaVersion" in source) || source.sqliteSchemaVersion > SQLITE_SCHEMA_VERSION)
    throw new DatabaseMigrationError("Use the same database engine and a compatible schema at the destination.");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  using _offline = acquireSqliteLifecycle(path);

  if (sqliteStatus(path) !== "bootstrap" || (await Bun.file(path + ".authority").exists()))
    throw new DatabaseMigrationError("Use an empty SQLite database destination for the restore.");
  await requireStorageSpace(dirname(path), BigInt(source.databaseBytes) * 2n);
}

export async function withTrialDatabase<T>(env: NodeJS.ProcessEnv, use: (env: NodeJS.ProcessEnv) => Promise<T>) {
  const directory = await mkdtemp(join(dirname(requiredSqlitePath(env)), ".canopy-trial-"));

  try {
    return await use({ ...env, CANOPY_SQLITE_PATH: join(directory, "gateway.sqlite") });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function inspectDatabase(env: NodeJS.ProcessEnv) {
  return sqliteMetadata(requiredSqlitePath(env), env);
}

export async function readRestoreReceipt(env: NodeJS.ProcessEnv, runId: string) {
  const path = requiredSqlitePath(env);

  if (pendingSqliteRestore(path, runId) || sqliteStatus(path) === "bootstrap") return undefined;
  using db = openRelocationDatabase(path, 5000, true);

  return (
    db
      .query<RestoreReceipt, [string]>(
        "SELECT run_id AS runId,archive_sha256 AS archiveSha256 FROM gateway_relocation_receipts WHERE run_id=?",
      )
      .get(runId) ?? undefined
  );
}

export async function inspectTrialSample(env: NodeJS.ProcessEnv) {
  using db = openRelocationDatabase(requiredSqlitePath(env));

  return db
    .query<{ threads: number; workers: number; devices: number; attachments: number }, []>(`SELECT
    (SELECT count(*) FROM threads) AS threads,(SELECT count(*) FROM workers) AS workers,
    (SELECT count(*) FROM mobile_devices) AS devices,(SELECT count(*) FROM attachments) AS attachments`)
    .get()!;
}
