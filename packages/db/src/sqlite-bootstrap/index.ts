import { Database } from "bun:sqlite";
import { linkSync, rmSync } from "node:fs";
import { isAbsolute } from "node:path";
import { readSqliteSnapshot } from "./inspection.ts";
import { sqliteArchiveVersion, upgradeSqliteFile } from "../sqlite-schema/upgrade.ts";
import { assertSqliteSchema, createSqliteSchema, SQLITE_SCHEMA_VERSION } from "../sqlite-schema/index.ts";
import { importPostgresToSqlite, isImportedSqlite } from "../sqlite-import/index.ts";
import {
  type Authority,
  locked,
  openAuthority,
  readAuthority,
  recordIntent,
  verifyInstallationId,
} from "./authority.ts";

import {
  assertNoOrphanSidecars,
  initializePrivateFile,
  inspectDatabase,
  prepareDirectory,
  regularFile,
  syncDirectory,
  trySqliteFileLease,
} from "./files.ts";

function authorityFile(path: string) {
  if (!isAbsolute(path)) throw new Error("CANOPY_SQLITE_PATH must be an absolute path.");

  return `${path}.authority`;
}

function identity(db: Database) {
  return db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='canopy_database_identity'").get()
    ? db.query<{ id: string }, []>("SELECT id FROM canopy_database_identity WHERE singleton=1").get()?.id
    : undefined;
}

function installIdentity(db: Database, id: string) {
  db.exec(
    "CREATE TABLE canopy_database_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL) STRICT",
  );
  db.query("INSERT INTO canopy_database_identity VALUES(1,?)").run(id);
}

function inspectRecord<A>(path: string, read: (db: Database) => A, inspectOnly: boolean) {
  if (inspectOnly) return readSqliteSnapshot(path, read);
  using db = inspectDatabase(path);

  return db.transaction(() => read(db)).deferred();
}

function checkTarget(path: string, record: Authority, inspectOnly = false) {
  if (record.source === "restore" && !record.ready)
    throw new Error("Resume the interrupted SQLite archive restore before starting the gateway.");

  if (!regularFile(path)) {
    if (record.ready) throw new Error("The authoritative SQLite database is missing.");
    assertNoOrphanSidecars(path);
    assertNoOrphanSidecars(path + ".postgres-import");

    if (record.source === "postgres") isImportedSqlite(path, record.id, inspectOnly);

    if (record.source === "fresh" && regularFile(path + ".postgres-import"))
      throw new Error("An existing PostgreSQL import conflicts with fresh initialization.");

    return false;
  }

  // An offline upgrader may commit between statements made by a concurrent status reader.
  const { version, targetId } = inspectRecord(
    path,
    (db) => ({ version: sqliteArchiveVersion(db), targetId: identity(db) }),
    inspectOnly,
  );

  if (targetId === record.id) return version;

  if (targetId || record.ready || record.source !== "postgres" || !isImportedSqlite(path, record.id, inspectOnly))
    throw new Error("The SQLite database does not match this installation.");

  // A verified, published import can be recovered after a crash before the identity write.
  return false;
}

/** Installation preflight for the desktop supervisor. A missing published file must never trigger reimport. */
export function sqliteInstallation(path: string, installationId?: string, inspectOnly = false) {
  const marker = authorityFile(path);

  verifyInstallationId(installationId);
  assertNoOrphanSidecars(marker);

  if (regularFile(marker)) {
    const record = inspectRecord(marker, readAuthority, inspectOnly);

    if (record) {
      verifyInstallationId(installationId, record);
      const valid = checkTarget(path, record, inspectOnly);

      return record.ready && valid ? { id: record.id, version: valid } : undefined;
    }
  }

  if (regularFile(path) || regularFile(path + ".postgres-import"))
    throw new Error("The SQLite database has no matching authority record.");
  assertNoOrphanSidecars(path);
  assertNoOrphanSidecars(path + ".postgres-import");

  return undefined;
}

export function sqliteInstallationId(path: string, installationId?: string) {
  const installation = sqliteInstallation(path, installationId);

  if (installation && installation.version !== SQLITE_SCHEMA_VERSION)
    throw new Error("The authoritative SQLite database requires a schema upgrade.");

  return installation?.id;
}

export function sqliteStatus(path: string, installationId?: string): "ready" | "upgrade" | "bootstrap" {
  const installation = sqliteInstallation(path, installationId);

  if (!installation) return "bootstrap";

  return installation.version === SQLITE_SCHEMA_VERSION ? "ready" : "upgrade";
}

async function upgradeTarget(path: string) {
  using lease = trySqliteFileLease(path + ".lifecycle");

  if (!lease) throw new Error("Stop the serving gateway before upgrading its SQLite database.");
  using db = new Database(path, { readwrite: true });
  await upgradeSqliteFile(db);
}

function migratedInstallation(path: string, authority: Database, expectedId?: string) {
  const record = readAuthority(authority);

  if (record?.source !== "postgres" || !record.ready) return;
  verifyInstallationId(expectedId, record);

  return checkTarget(path, record) ? record.id : undefined;
}

export function serverSqliteMigrationNotice(path: string): { installationId: string } | undefined {
  const marker = authorityFile(path);
  assertNoOrphanSidecars(marker);

  if (!regularFile(marker)) return;
  using authority = inspectDatabase(marker);

  return authority
    .transaction(() => {
      const installationId = migratedInstallation(path, authority);

      if (!installationId) return;

      // Older authorities have no acknowledgement table. Leave reads side-effect free.
      const table = authority
        .query("SELECT 1 FROM sqlite_schema WHERE name='server_migration_ack' AND type='table'")
        .get();

      if (table && authority.query("SELECT 1 FROM server_migration_ack WHERE installation_id=?").get(installationId))
        return;

      return { installationId };
    })
    .deferred();
}

export async function acknowledgeServerSqliteMigration(path: string, installationId: string): Promise<void> {
  const marker = authorityFile(path);
  verifyInstallationId(installationId);
  assertNoOrphanSidecars(marker);

  if (!regularFile(marker)) throw new Error("Missing SQLite installation authority.");
  using authority = openAuthority(marker, { existing: true });

  await locked(authority, () => {
    if (!migratedInstallation(path, authority, installationId))
      throw new Error("No completed PostgreSQL migration for this installation.");
    authority.exec("CREATE TABLE IF NOT EXISTS server_migration_ack(installation_id TEXT PRIMARY KEY) STRICT");
    authority
      .query("INSERT INTO server_migration_ack(installation_id) VALUES(?) ON CONFLICT DO NOTHING")
      .run(installationId);
  });
}

function createFresh(path: string, id: string) {
  const stage = `${path}.${id}.initializing`;

  // Only this durable intent owns this private staging name and the surrounding lock.
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(stage + suffix, { force: true });
  initializePrivateFile(stage);

  try {
    {
      using db = new Database(stage, { readwrite: true });
      db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON");
      createSqliteSchema(db);
      db.transaction(() => installIdentity(db, id)).immediate();
      assertSqliteSchema(db);
      db.exec("PRAGMA journal_mode=DELETE");
    }

    linkSync(stage, path);
    syncDirectory(path);
  } finally {
    rmSync(stage, { force: true });
    syncDirectory(path);
  }
}

export interface SqliteBootstrapOptions {
  readonly sqlitePath: string;
  readonly installationId?: string;
  readonly postgresUrl?: string;
  readonly legacyRuntimeRole?: string;
  readonly prepareSource?: () => Promise<void>;
  readonly isolatedLegacySource?: boolean;
}

/** The separate SQLite authority record serializes initializers across processes. Holding its
 * transaction leaves the data file available for the source importer and SQLite integrity checks. */
export async function bootstrapSqlite(options: SqliteBootstrapOptions) {
  const path = options.sqlitePath;
  const marker = authorityFile(path);

  if (sqliteStatus(path, options.installationId) === "ready") return;
  prepareDirectory(path);
  using authority = openAuthority(marker);
  await locked(authority, () => {
    const current = readAuthority(authority);

    if (!current) {
      if (regularFile(path) || regularFile(path + ".postgres-import"))
        throw new Error("The SQLite database has no matching authority record.");
      assertNoOrphanSidecars(path);
      assertNoOrphanSidecars(path + ".postgres-import");
    }

    recordIntent(authority, options.postgresUrl ? "postgres" : "fresh", options.installationId);
  });
  await locked(authority, async () => {
    const record = readAuthority(authority);

    if (!record) throw new Error("The database bootstrap record is missing.");
    const valid = checkTarget(path, record);

    if (valid && valid !== SQLITE_SCHEMA_VERSION) await upgradeTarget(path);

    if (record.ready) return;

    if (!valid) {
      if (record.source === "fresh") {
        if (options.postgresUrl) throw new Error("A fresh SQLite initialization conflicts with a PostgreSQL source.");
        createFresh(path, record.id);
      } else {
        if (!regularFile(path)) {
          if (!options.postgresUrl)
            throw new Error("Resuming the database import requires its configured PostgreSQL source.");
          await importPostgresToSqlite({ ...options, postgresUrl: options.postgresUrl, operationId: record.id });
        }

        if (!isImportedSqlite(path, record.id)) throw new Error("The PostgreSQL import receipt could not be verified.");
        using db = new Database(path, { readwrite: true });

        if (sqliteArchiveVersion(db) !== SQLITE_SCHEMA_VERSION) await upgradeTarget(path);
        db.transaction(() => installIdentity(db, record.id)).immediate();
      }
    }

    if (!checkTarget(path, record)) throw new Error("The SQLite database identity could not be verified.");

    if (valid && record.source === "fresh") {
      // The publisher was killed between linking the verified file and committing ready.
      syncDirectory(path);
      rmSync(`${path}.${record.id}.initializing`, { force: true });
      syncDirectory(path);
    }

    authority.query("UPDATE authority SET ready=1 WHERE singleton=1 AND id=?").run(record.id);
  });
}

export { publishSqliteRestore, pendingSqliteRestore } from "./restore.ts";

export {
  assertSqliteSchema,
  isSqliteSchemaInternalTable,
  sqlitePostgresMigration,
  SQLITE_SCHEMA_VERSION,
  POSTGRES_BASELINE_MIGRATION,
} from "../sqlite-schema/index.ts";

export { registerSqliteSchemaFunctions } from "../sqlite-schema/functions.ts";

export { trySqliteFileLease } from "./files.ts";

export { sqliteArchiveVersion, upgradeSqliteSchema } from "../sqlite-schema/upgrade.ts";
