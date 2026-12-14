import { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { lstatSync } from "node:fs";
import { createSqliteImportTables, finishSqliteImportSchema } from "../sqlite-schema/index.ts";
import { upgradeSqliteFile } from "../sqlite-schema/upgrade.ts";
import { ImportError, readCatalog, targetTables } from "./catalog.ts";
import { isImportedSqlite, publishImport, recordTarget } from "./publication.ts";
import { fencedSnapshot, withImportSource, type PostgresImportOptions } from "./source.ts";
import { checkConstraints, copySequences, transferTable } from "./transfer.ts";

export { isImportedSqlite, type PostgresImportOptions };

async function copySnapshot(db: Database, source: SQL, names: string[], operation: string) {
  const tables = await readCatalog(source, db, names);
  db.run("PRAGMA foreign_keys=OFF");
  db.run("BEGIN IMMEDIATE");

  try {
    for (const table of tables) await transferTable(source, db, table, false);
    await copySequences(source, db);
    db.run("COMMIT");
  } catch (error) {
    if (db.inTransaction) db.run("ROLLBACK");
    throw error;
  }

  db.run("PRAGMA foreign_keys=ON");
  finishSqliteImportSchema(db);

  for (const table of tables) await transferTable(source, db, table, true);
  checkConstraints(db);
  await upgradeSqliteFile(db);
  recordTarget(db, operation);
}

/** Prepare an empty private sibling, copy and verify one PG snapshot, commit the old gateway
 * startup fence, then atomically publish the database. A failed copy can be safely retried.
 * sqlitePath's parent directory must already exist and belong to this Canopy installation. */
export async function importPostgresToSqlite(options: PostgresImportOptions): Promise<void> {
  try {
    if (isImportedSqlite(options.sqlitePath, options.operationId)) return;

    if (lstatSync(options.sqlitePath, { throwIfNoEntry: false }))
      throw new ImportError("An unrelated SQLite target already exists");
    await withImportSource(options, async (guard, reader, identity) => {
      await publishImport(
        options.sqlitePath,
        identity,
        async (staging, operation) => {
          const db = new Database(staging, { readwrite: true, strict: true });

          try {
            db.run("PRAGMA journal_mode=DELETE");
            db.run("PRAGMA synchronous=FULL");
            createSqliteImportTables(db);
            const names = targetTables(db);
            await fencedSnapshot(guard, reader, names, operation, (snapshot) =>
              copySnapshot(db, snapshot, names, operation),
            );
          } finally {
            db.close();
          }
        },
        options.operationId,
      );
    });
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      "Could not complete the Canopy PostgreSQL import. Check source access, database locks and available disk space.",
    );
  }
}
