import { Database } from "bun:sqlite";
import { constants, copyFileSync, linkSync, rmSync } from "node:fs";
import { isAbsolute } from "node:path";
import { SQLITE_SCHEMA_VERSION } from "../sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteFile } from "../sqlite-schema/upgrade.ts";
import { locked, openAuthority, readAuthority, recordIntent } from "./authority.ts";

import { assertNoOrphanSidecars, inspectDatabase, prepareDirectory, regularFile, syncDirectory } from "./files.ts";

interface RestoreOperation {
  readonly archiveSha256: string;
  readonly runId?: string;
}

function restoreIntent(db: Database) {
  return db.query<{ digest: string; run: string | null }, []>("SELECT digest,run FROM restore WHERE singleton=1").get();
}

export function pendingSqliteRestore(path: string, runId: string) {
  assertNoOrphanSidecars(path + ".authority");

  if (!regularFile(path + ".authority")) return false;
  using authority = inspectDatabase(path + ".authority");
  const record = readAuthority(authority);

  return record?.source === "restore" && !record.ready && restoreIntent(authority)?.run === runId;
}

function compatibleIntent(authority: Database, operation: RestoreOperation) {
  const record = readAuthority(authority);

  if (record?.source !== "restore") throw new Error("Use an empty SQLite database destination for the restore.");
  const saved = restoreIntent(authority);

  if (!saved || saved.digest !== operation.archiveSha256 || saved.run !== (operation.runId ?? null))
    throw new Error("The SQLite destination belongs to another restore.");

  return record;
}

function checkPublished(path: string, id: string) {
  using db = inspectDatabase(path);
  const version = sqliteArchiveVersion(db);

  if (!db.query("SELECT 1 FROM canopy_database_identity WHERE singleton=1 AND id=?").get(id))
    throw new Error("The published SQLite database belongs to another installation.");

  return version;
}

function emptyTarget(path: string) {
  assertNoOrphanSidecars(path + ".postgres-import");

  if ([path, path + ".postgres-import", path + "-wal", path + "-shm", path + "-journal"].some(regularFile))
    throw new Error("Use an empty SQLite database destination for the restore.");
}

/** The caller provides a private, authenticated image and holds the offline gateway lifecycle lease.
 * A committed intent prevents startup from treating an interrupted restore as a fresh database. */
export async function publishSqliteRestore(path: string, image: string, operation: RestoreOperation) {
  if (!isAbsolute(path)) throw new Error("Use an absolute SQLite database path.");
  prepareDirectory(path);
  using authority = openAuthority(path + ".authority");
  await locked(authority, () => {
    if (readAuthority(authority)) {
      compatibleIntent(authority, operation);

      return;
    }

    emptyTarget(path);
    recordIntent(authority, "restore");
    authority.exec(
      "CREATE TABLE restore(singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, run TEXT) STRICT",
    );
    authority.query("INSERT INTO restore VALUES(1,?,?)").run(operation.archiveSha256, operation.runId ?? null);
  });
  await locked(authority, async () => {
    const record = compatibleIntent(authority, operation);
    const stage = path + "." + record.id + ".restoring";

    if (regularFile(path)) {
      const version = checkPublished(path, record.id);

      if (record.ready && !operation.runId) throw new Error("The SQLite restore destination already exists.");

      if (version !== SQLITE_SCHEMA_VERSION) {
        // The signed image was already linked by the previous release, before its authority commit.
        using db = new Database(path, { readwrite: true });
        await upgradeSqliteFile(db);
      }
    } else {
      if (record.ready) throw new Error("The authoritative SQLite database is missing.");
      emptyTarget(path);

      for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(stage + suffix, { force: true });
      copyFileSync(image, stage, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);

      try {
        using db = new Database(stage, { readwrite: true });
        db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
        await upgradeSqliteFile(db);

        if (db.query("UPDATE canopy_database_identity SET id=? WHERE singleton=1").run(record.id).changes !== 1)
          throw new Error("The restored SQLite database is missing its identity.");
      } catch (error) {
        rmSync(stage, { force: true });
        throw error;
      }

      linkSync(stage, path);
    }

    syncDirectory(path);
    rmSync(stage, { force: true });
    syncDirectory(path);
    authority.query("UPDATE authority SET ready=1 WHERE singleton=1 AND id=?").run(record.id);
  });
}
