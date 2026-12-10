import { Database } from "bun:sqlite";
import { sqliteArchiveVersion, POSTGRES_BASELINE_MIGRATION, publishSqliteRestore } from "@canopy/db/sqlite-bootstrap";
import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { ownerError, verifiedIdentity, type DatabaseSnapshot } from "./postgres-metadata.ts";
import { validateReceipt, type RestoreReceipt } from "./postgres-target.ts";
import { openRelocationDatabase } from "./sqlite-relocation.ts";

export type SqliteSnapshot = Omit<DatabaseSnapshot, "postgresMajor"> & {
  engine: "sqlite";
  sqliteSchemaVersion: number;
};

function snapshot(db: Database, env: NodeJS.ProcessEnv, version = sqliteArchiveVersion(db)): SqliteSnapshot {
  const owner = db
    .query<{ id: string }, [string]>("SELECT id FROM users WHERE email=?")
    .get(env["CANOPY_DEV_USER_EMAIL"] ?? "dev@localhost");

  if (!owner) throw new DatabaseMigrationError(ownerError);

  const rows = db
    .query<{ owner: string; nodeId: string; certificate: string; privateKey: string }, []>(
      "SELECT owner_user_id AS owner,node_id AS nodeId,certificate,hex(private_key) AS privateKey FROM computer_identity",
    )
    .all();

  const identity = rows[0];

  if (rows.length > 1 || (identity && identity.owner !== owner.id)) throw new DatabaseMigrationError(ownerError);

  return {
    engine: "sqlite" as const,
    sqliteSchemaVersion: version,
    schemaMigration: version === 1 ? 243 : POSTGRES_BASELINE_MIGRATION,
    ...verifiedIdentity(identity, env),
  };
}

export function sqliteMetadata(path: string, env: NodeJS.ProcessEnv) {
  using db = openRelocationDatabase(path, 5000, true);

  return db.transaction(() => snapshot(db, env)).deferred();
}

export function dumpSqlite(path: string, archive: string) {
  using db = openRelocationDatabase(path, 5000, true);
  db.query("VACUUM INTO ?").run(archive);
}

export function inspectSqliteArchive(archive: string, env: NodeJS.ProcessEnv) {
  using db = new Database(archive, { readonly: true });
  const version = sqliteArchiveVersion(db);

  if (
    db.query<{ integrity_check: string }, []>("PRAGMA integrity_check(1)").get()?.integrity_check !== "ok" ||
    db.query("PRAGMA foreign_key_check").get() ||
    !db.query("SELECT 1 FROM canopy_database_identity WHERE singleton=1").get()
  )
    throw new DatabaseMigrationError("The SQLite archive failed database integrity verification.");

  return snapshot(db, env, version);
}

export async function restoreSqliteArchive(path: string, image: string, digest: string, receipt?: RestoreReceipt) {
  if (receipt) {
    const expected = validateReceipt(receipt);
    using db = new Database(image, { readwrite: true });
    sqliteArchiveVersion(db);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    db.transaction(() => {
      if (
        !db.query("SELECT 1 FROM gateway_relocation_fence WHERE operation_id=? AND state='drained'").get(expected.runId)
      )
        throw new DatabaseMigrationError("The final archive must contain the matching drained gateway fence.");
      db.query("INSERT INTO gateway_relocation_receipts(run_id,archive_sha256) VALUES(?,?)").run(
        expected.runId,
        expected.archiveSha256,
      );
    }).immediate();
  }

  await publishSqliteRestore(path, image, { archiveSha256: digest, ...(receipt && { runId: receipt.runId }) });
}
