import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { linkSync, rmSync } from "node:fs";
import {
  assertNoOrphanSidecars,
  initializePrivateFile,
  inspectDatabase,
  prepareMarkerFile,
  regularFile,
  syncDirectory,
} from "../sqlite-bootstrap/files.ts";
import { readSqliteSnapshot } from "../sqlite-bootstrap/inspection.ts";
import { sqliteArchiveVersion } from "../sqlite-schema/upgrade.ts";
import { ImportError } from "./catalog.ts";

interface Receipt {
  operation: string;
  published: number;
  source: string;
}

function receipt(db: Database) {
  const rows = db.query<Receipt, []>("SELECT operation, published, source FROM import_receipt").all();
  const [row] = rows;

  if (rows.length !== 1 || !row || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.operation))
    throw new ImportError("Invalid SQLite import receipt");

  return row;
}

function verifyTarget(db: Database, operation: string) {
  sqliteArchiveVersion(db);
  const rows = db.query<{ operation: string }, []>("SELECT operation FROM canopy_postgres_import").all();

  if (rows.length !== 1 || rows[0]?.operation !== operation)
    throw new ImportError("SQLite database does not match the import receipt");
}

function checkTarget(path: string, operation: string) {
  using db = inspectDatabase(path);
  verifyTarget(db, operation);
}

function publishedReceipt(db: Database, target: boolean, operationId?: string) {
  // A killed first startup can leave an empty receipt inode.
  if (!target && !db.query("SELECT name FROM sqlite_schema LIMIT 1").get()) return;
  const row = receipt(db);
  requireOperation(row, operationId);

  if (!target && row.published) throw new ImportError("Previously imported SQLite database is missing");

  return target ? row : undefined;
}

/** Can run with PostgreSQL decommissioned. Inspection validates interrupted publication without completing it. */
export function isImportedSqlite(sqlitePath: string, operationId?: string, inspectOnly = false): boolean {
  try {
    const target = regularFile(sqlitePath);
    const path = sqlitePath + ".postgres-import";
    assertNoOrphanSidecars(path);

    if (!regularFile(path)) return false;

    if (inspectOnly) {
      const row = readSqliteSnapshot(path, (db) => publishedReceipt(db, target, operationId));

      if (!row) return false;
      readSqliteSnapshot(sqlitePath, (db) => verifyTarget(db, row.operation));

      return true;
    }

    using db = new Database(path, { readwrite: true });
    const row = publishedReceipt(db, target, operationId);

    if (!row) return false;
    checkTarget(sqlitePath, row.operation);

    if (!row.published) {
      db.transaction(() => {
        // A crash between linking the verified file and recording publication.
        syncDirectory(sqlitePath);
        rmSync(sqlitePath + ".import-" + row.operation, { force: true });
        syncDirectory(sqlitePath);
        db.run("UPDATE import_receipt SET published=1");
      }).immediate();
    }

    return true;
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError("Invalid SQLite import receipt or target");
  }
}

export function recordTarget(db: Database, operation: string) {
  db.run("CREATE TABLE canopy_postgres_import(operation TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID");
  db.query("INSERT INTO canopy_postgres_import VALUES (?)").run(operation);
}

function requireOperation(row: Receipt, operationId?: string) {
  if (operationId !== undefined && row.operation !== operationId)
    throw new ImportError("The PostgreSQL import receipt does not match the installation intent");
}

function openReceipt(path: string, source: string, operationId?: string) {
  prepareMarkerFile(path);
  const db = new Database(path, { readwrite: true });

  try {
    db.run("PRAGMA synchronous=FULL");
    db.transaction(() => {
      db.run(
        "CREATE TABLE IF NOT EXISTS import_receipt(singleton INTEGER PRIMARY KEY CHECK(singleton=1), operation TEXT NOT NULL, source TEXT NOT NULL, published INTEGER NOT NULL CHECK(published IN (0,1))) STRICT",
      );
      db.query("INSERT INTO import_receipt VALUES (1,?,?,0) ON CONFLICT(singleton) DO NOTHING").run(
        operationId ?? randomUUID(),
        source,
      );
    }).immediate();
    syncDirectory(path);
    db.run("BEGIN IMMEDIATE");

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function publishImport(
  path: string,
  source: string,
  build: (staging: string, operation: string) => Promise<void>,
  operationId?: string,
) {
  const receiptPath = path + ".postgres-import";

  if (regularFile(path) && !regularFile(receiptPath))
    throw new ImportError("An unrelated SQLite target already exists");
  const marker = openReceipt(receiptPath, source, operationId);

  try {
    const row = receipt(marker);
    requireOperation(row, operationId);

    if (row.source !== source) throw new ImportError("PostgreSQL source does not match the previous import attempt");
    // Guard by the durable receipt and transaction lock, so a concurrent import cannot remove these files.
    const staging = path + ".import-" + row.operation;

    if (regularFile(path)) {
      checkTarget(path, row.operation);
      syncDirectory(path);
    } else {
      if (row.published) throw new ImportError("Previously imported SQLite database is missing");

      // A cold WAL from a missing destination must never be replayed over a newly published database.
      assertNoOrphanSidecars(path);

      for (const ext of ["-wal", "-shm", "-journal", ""]) rmSync(staging + ext, { force: true });
      initializePrivateFile(staging);

      try {
        await build(staging, row.operation);
        linkSync(staging, path); // Atomic create-if-absent. Never replace a concurrent startup's target.
        syncDirectory(path);
      } finally {
        for (const ext of ["-wal", "-shm", "-journal", ""]) rmSync(staging + ext, { force: true });
      }
    }

    // A kill between link and receipt commit leaves the matching complete target in place.
    rmSync(staging, { force: true });
    syncDirectory(path);
    marker.run("UPDATE import_receipt SET published=1");
    marker.run("COMMIT");
  } finally {
    marker.close();
  }
}
